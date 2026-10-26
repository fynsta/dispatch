import { BellRing, CalendarClock, CaseSensitive, Check, ChevronDown, ChevronUp, CheckCheck, Clock, FileLock, KeyRound, LayoutTemplate, Link2, Lock, LockOpen, MailCheck, MailX, Mic, Paperclip, Quote, ShieldCheck, ShieldOff, Sparkles, SquareArrowOutUpRight, TextCursorInput, TextSearch, Trash2, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type ChangeEvent, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import { fold } from '../../../server/fold.js'
import { AllowAccess } from '../settings/Access'
import { AddressInput, loadGroups } from './AddressInput'
import { Availability } from '../calendar/Availability'
import { Confirm } from '../components/Confirm'
import { ContextMenu } from '../components/ContextMenu'
import { WriteBar, type WriteMode } from '../settings/Ai'
import { api, apiStream, type Account, type Attachment, type ContactGroup, type Draft, type Identity, type Saved, type Snippet, type Template, type TemplateInfo, type VoiceState } from '../api'
import { Dictated, DictationStrip, useDictation } from '../voice/Dictation'
import { commandEdit, fitted, languageOf, namesIn, namesInQuote, textOfHtml, type Command } from '../voice/spoken'
import { useDarkScheme } from '../mail/appearance'
import { isAddress, recipients, signatureBlock, signatureOf, swapSignature, takesNoReplies, withFirstName } from './drafts'
import { Editor, type RichText } from './Editor'
import { matchesIn, nearest, replaceOne } from './find'
import { mentionsAttachment, ownText } from './forgotten'
import { filesLimit, filesSize, largestOf, size } from './largest'
import { locale, t, tn, tx } from '../i18n'
import { textOf, type Edit } from './rich'
import { When } from '../components/When'
import { describe, remindChoices, sendChoices } from '../times'
import { shown } from '../keys'
import { computer } from '../platform'
import { MailFrame } from '../mail/MessageBody'

/** A forward's files, named at once and on their way: sending, sending later and closing wait for them. */
export type Attaching = { names: string[]; files: Promise<Attachment[] | Error> }
/** What became of a draft closed: saved in Drafts, or kept on this Mac until Drafts can take it. */
export type Stored = { saved?: Saved; kept?: boolean }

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
  /** Whether misspelled words in the subject and the body are underlined: Settings → Writing. */
  spellcheck?: boolean
  /** Dictation, ⌘D, as Settings → Writing has it; without it, there is none. */
  voice?: VoiceState
  /** Starts listening as it opens, as a reply by voice does. */
  listen?: boolean
  /** Dictation's settings as the server has them after a change made from the strip, such as a model downloaded. */
  onVoice?: (voice: VoiceState) => void
  /** Opens Settings → Writing, where dictation is set up. */
  onVoiceSettings?: () => void
  /** Offered with the snippets for `;`; Save as template adds to them, with `onSaveTemplate`. */
  templates?: TemplateInfo[]
  onSaveTemplate?: (name: string, draft: Draft) => Promise<void>
  error?: string
  /**
   * Sending is the app's: it waits a few seconds, in which it can be undone. The composer closes at once, without saving
   * what was written since; `saved` is the copy in Drafts once a save already under way is done, for the app to remove.
   */
  onSend: (draft: Draft, saved: Promise<Saved | undefined>) => void
  /** Where the message answers or passes on a conversation that can be marked done: sending it and marking it done, ⌘⌥↵. */
  onSendAndDone?: (draft: Draft, saved: Promise<Saved | undefined>) => void
  /** Sending later is the app's too. */
  onSendLater: (draft: Draft, at: Date, saved: Promise<Saved | undefined>) => void
  /**
   * Closed at once, with `stored` what becomes of the draft as it is saved after: in Drafts where `saved` says, or `kept`
   * on this Mac when Drafts could not take it as it was last written, until it can; none when it was discarded.
   */
  onClose: (stored?: Promise<Stored>) => void
  /** Where drafts can have windows of their own: closed here, saved, to go on in one. */
  onPopOut?: (draft: Draft) => void
  /** In a window of its own, it is all the window shows, and the window's title is its subject. */
  windowed?: boolean
  /** Changes when the window it is in is asked to close: it closes as Esc would, keeping the draft. */
  closeRequest?: number
  /**
   * The user's booking link, once Dispatch has a server people book through (see AVAILABILITY.md): {booking_link} in what
   * is written becomes it, and Share availability shows.
   */
  bookingLink?: string | null
  /** Changes to open Share availability, as ⌘K asks. */
  shareRequest?: number
  /** Counts ⌘K → Move to Bcc, while `onExposed` says there are people to move. */
  bccRequest?: number
  /** Hears whether a contact group's people in To and Cc would see each other's addresses, for ⌘K's Move to Bcc. */
  onExposed?: (exposed: boolean) => void
}

/** What was asked for while a forward's files were on their way, to do once they are in. */
type Queued = { then: 'send'; done?: boolean } | { then: 'close' | 'window' } | { then: 'later'; at: Date }

/**
 * What to ask about before a message goes, and whether it was to go now or at a time still to be picked; `done` that its
 * conversation is to be marked done as it goes.
 */
type Asking = { about: 'refused' | 'noreply' | 'attachment' | 'size' | 'documents' | 'subject'; then: 'send' | 'later'; done?: boolean }

/** What Write with AI is asked to do, and the part of the text, from `start` to `end`, that what it writes takes the place of. */
type Writing = { mode: WriteMode; start: number; end: number; tidy?: boolean }

/** A `;` and the start of a snippet's or template's name, typed in the body from `start` to the caret at `end`. */
type Typing = { start: number; end: number; name: string }
type Offer = { snippet: Snippet } | { template: TemplateInfo }
const nameOf = (offer: Offer) => ('snippet' in offer ? offer.snippet.name : offer.template.name)

const contentOf = (d: Draft) => JSON.stringify({ ...d, saved: undefined, newer: undefined })

export function Composer(props: Props) {
  const { draft: initial, attaching, accounts, identities = {}, signatures, snippets, ai = false, spellcheck = true, templates = [], error: initialError = '', onSend, onSendAndDone, onSendLater, onClose } = props
  const { onSaveTemplate, onPopOut, windowed = false, closeRequest = 0, voice, listen = false, onVoice = () => {}, onVoiceSettings, bookingLink = null, shareRequest = 0, bccRequest = 0, onExposed } = props
  const [draft, setDraft] = useState(initial)
  // The right-click menu of an attached file, by its place in the draft's files.
  const [fileMenu, setFileMenu] = useState<{ x: number; y: number; at: number } | null>(null)
  const [arriving, setArriving] = useState(attaching?.names ?? [])
  const [queued, setQueued] = useState<Queued | null>(null)
  // Files on their way to the account's Drive or OneDrive, to go as links: sending waits for them as for those arriving.
  const [uploading, setUploading] = useState<Attachment[]>([])
  const [discarding, setDiscarding] = useState(false)
  // Share availability, while it shows; the links for one message it put in, closed if the message is discarded.
  const [sharing, setSharing] = useState(false)
  const shared = useRef<string[]>([])
  const [copies, setCopies] = useState(Boolean(initial.cc || initial.bcc))
  const [error, setError] = useState(initialError)
  // What is wrong with the recipients, as sending found; gone as they change.
  const [addressError, setAddressError] = useState('')
  const [status, setStatus] = useState('')
  // Saving to Drafts shows as a faint mark, not in words: turning while it saves, a check once it has.
  const [inDrafts, setInDrafts] = useState<'saving' | 'saved' | null>(initial.saved ? 'saved' : null)
  // Which time is being picked: when to send, or when the message comes back if nobody answers.
  const [picking, setPicking] = useState<'later' | 'remind' | null>(null)
  const [typing, setTyping] = useState<Typing | null>(null)
  const [choice, setChoice] = useState(0)
  // The name being typed for Save as template, while it is.
  const [naming, setNaming] = useState<string | null>(null)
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
  const body = useRef<RichText | null>(null)
  const files = useRef<HTMLInputElement>(null)
  const caret = useRef<[number, number] | null>(null)
  const [showQuote, setShowQuote] = useState(false)
  const dark = useDarkScheme()
  // A new message's body starts above its signature, not below it, wherever focus comes from.
  const placed = useRef(Boolean(initial.saved))
  // The draft is saved to the account's Drafts folder two seconds after each change, one save at a time.
  const saved = useRef(initial.saved)
  // What it opens with is in Drafts only if it was saved there: a message sent before its first save and taken back,
  // one kept on this Mac or taken off the schedule, or a link's or a template's goes there, changed or not; so does one
  // with text newer than its copy in Drafts. A forward nobody has touched stays out until it is.
  const lastSaved = useRef((initial.saved && !initial.newer) || attaching ? contentOf(initial) : '')
  const saving = useRef(Promise.resolve())
  const done = useRef(false)
  const latest = useRef(draft)
  latest.current = draft
  // And on this Mac, a moment after each change, so that what is typed outlives a quit and a Drafts folder out of reach.
  const kept = initial.kept ?? ''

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
        return setError(t('The attachments could not be added: {error}', { error: files.message }))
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
    if (arriving.length || uploading.length || !queued) return
    setQueued(null)
    if (queued.then === 'send') send(queued.done)
    else if (queued.then === 'later') sendLater(queued.at)
    else if (queued.then === 'window') popOut()
    else close()
  }, [arriving, uploading, queued])

  useEffect(() => {
    if (closeRequest) close()
  }, [closeRequest])

  useEffect(() => {
    if (shareRequest && bookingLink) setSharing(true)
  }, [shareRequest])

  // More than ten people of a contact group in To and Cc, who would see each other's addresses: said once a draft, until
  // moved to Bcc or left as they are. Group addresses never count, as their people's addresses stay on the server.
  const [contactGroups, setContactGroups] = useState<ContactGroup[]>([])
  useEffect(() => void loadGroups().then(setContactGroups), [])
  const [exposureSettled, setExposureSettled] = useState(false)
  const exposed = useMemo(() => {
    if (exposureSettled || !contactGroups.length) return undefined
    const open = new Set([draft.to, draft.cc ?? ''].flatMap(recipients).map(addressIn))
    let most: { group: ContactGroup; addresses: Set<string> } | undefined
    for (const group of contactGroups) {
      const addresses = new Set(group.members.map((m) => m.address.toLowerCase()).filter((a) => open.has(a)))
      if (addresses.size > EXPOSED && addresses.size > (most?.addresses.size ?? 0)) most = { group, addresses }
    }
    return most
  }, [draft.to, draft.cc, contactGroups, exposureSettled])
  useEffect(() => onExposed?.(Boolean(exposed)), [Boolean(exposed)])
  useEffect(() => () => onExposed?.(false), [])

  /** The contact group's people in To and Cc put in Bcc, where nobody sees whom else it went to. */
  function moveToBcc() {
    if (!exposed) return
    const kept = (line = '') => recipients(line).filter((r) => !exposed.addresses.has(addressIn(r)))
    const moved = [draft.to, draft.cc ?? ''].flatMap(recipients).filter((r) => exposed.addresses.has(addressIn(r)))
    setDraft((d) => ({ ...d, to: kept(d.to).join(', '), cc: kept(d.cc).join(', '), bcc: [...recipients(d.bcc ?? ''), ...moved].join(', ') }))
    setCopies(true)
    setExposureSettled(true)
  }

  useEffect(() => {
    if (bccRequest) moveToBcc()
  }, [bccRequest])

  // Addresses nobody reads, as a reply to a shop's noreply@ has: asked about before sending.
  const noReply = useMemo(
    () => [...new Set([draft.to, draft.cc ?? '', draft.bcc ?? ''].flatMap(recipients).filter(isAddress).map(addressIn).filter(takesNoReplies))],
    [draft.to, draft.cc, draft.bcc],
  )
  /** The no-reply addresses taken out, back to writing. */
  function removeNoReply() {
    setAsking(null)
    const kept = (line = '') => recipients(line).filter((r) => !noReply.includes(addressIn(r))).join(', ')
    setDraft((d) => ({ ...d, to: kept(d.to), cc: kept(d.cc), bcc: kept(d.bcc) }))
    body.current?.focus()
  }

  // {booking_link}, as a signature, snippet or template puts it in, is the user's booking link.
  useEffect(() => {
    if (bookingLink && draft.text.includes('{booking_link}')) setDraft((d) => ({ ...d, text: d.text.replaceAll('{booking_link}', () => bookingLink) }))
  }, [draft.text, bookingLink])

  useEffect(() => {
    if (windowed) document.title = draft.subject || t('New message')
  }, [windowed, draft.subject])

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

  /** What a reply or forward of plain-text mail quotes: in the text itself, below the signature, which the AI is given apart. */
  function quotedBelow(text: string) {
    const signature = signatureBlock(signatureOf(signatures, draft.accountId, draft.from))
    const at = signature ? text.lastIndexOf(signature) : -1
    return at < 0 ? '' : text.slice(at + signature.length).trim()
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

  /** Asks AI to write as `instruction` says, showing its text in the draft as it comes; with `tidy`, tidying what was dictated. */
  async function write(instruction: string, given: Writing | null = writing, tidy = false) {
    if (!given) return
    const { mode, start, end } = given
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
      const original = quote || !(inReplyTo || draft.forwarding || draft.forward) ? '' : quotedBelow(before)
      const asked = { accountId, from, to, cc, subject, quote, ...(original && { original }), replying: Boolean(inReplyTo), instruction, tidy, ...(tidy && { names: peopleNamed() }), text: mode === 'rewrite' || mode === 'selection' ? own : '', selected: mode === 'selection' ? before.slice(start, end) : '' }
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
    // Nothing worth keeping came back: the text is as it was, and the line says so.
    if (!stop.signal.aborted && !failed && !written.trim()) {
      if (written) setDraft((d) => ({ ...d, text: before }))
      return setWriteError(t('The model wrote nothing. Try again.'))
    }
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

  // Dictation, ⌘D: what is heard goes in where the caret is, in the message or the subject, a phrase at a time, so ⌘Z
  // takes back a phrase while it listens; once stopped, ⌘Z takes back all of it, as it does what AI wrote.
  const into = useRef<'body' | 'subject'>('body')
  // What each phrase put in, and where, which "delete that" takes back while it is still there.
  const said = useRef<{ from: number; text: string }[]>([])
  const dictated = useRef<{ before: string; start: number; end: number; words: number } | null>(null)
  const undictate = useRef<{ before: string; after: string } | null>(null)
  const [afterword, setAfterword] = useState<{ words: number; start: number; end: number } | null>(null)
  const quoteText = useMemo(() => textOfHtml(draft.quote ?? '').slice(0, 20_000), [draft.quote])
  /** Everyone in the message and the conversation it answers, and the user: the names dictation and Tidy up spell right. */
  function peopleNamed() {
    const d = latest.current
    const me = senders.find((s) => s.account.id === d.accountId && (!d.from || s.email === d.from))
    return [...new Set([...namesIn(d.to, d.cc ?? '', d.bcc ?? ''), ...namesInQuote(`${quoteText}\n${d.text}`), me?.name ?? '', me?.account.name ?? ''].filter(Boolean))]
  }
  const d = useDictation({
    voice,
    hint: languageOf(quoteText) ?? languageOf(draft.text),
    person: addressIn(draft.to.split(',')[0] ?? '') || undefined,
    names: peopleNamed,
    onWords: hear,
    onCommand: obey,
    onStart() {
      setAfterword(null)
      undictate.current = null
      said.current = []
      into.current = document.activeElement === subject.current ? 'subject' : 'body'
      const area = body.current
      if (into.current === 'body' && area && document.activeElement !== area) {
        area.focus()
        if (!placed.current) ((placed.current = true), area.setSelectionRange(0, 0))
      }
      const at = area?.selectionEnd ?? 0
      dictated.current = { before: latest.current.text, start: at, end: at, words: 0 }
    },
    onEnd() {
      const done = dictated.current
      dictated.current = null
      if (!done?.words) return
      undictate.current = { before: done.before, after: latest.current.text }
      setAfterword({ words: done.words, start: done.start, end: done.end })
      if (voice?.tidy === 'always' && ai) tidy(done)
    },
  })

  // What dictation says once stopped stays a while, then goes.
  useEffect(() => {
    if (!afterword) return
    const timer = setTimeout(() => setAfterword(null), 12_000)
    return () => clearTimeout(timer)
  }, [afterword])

  function hear(text: string) {
    const words = text.trim().split(/\s+/).length
    if (dictated.current) dictated.current.words += words
    if (into.current === 'subject') return setDraft((d) => ({ ...d, subject: (d.subject + fitted(d.subject, text)).replace(/[.]$/, '') }))
    const area = body.current
    if (!area) return
    const at = area.selectionEnd
    const insert = fitted(area.value.slice(0, at), text)
    said.current.push({ from: at, text: insert })
    apply({ from: at, to: at, insert, select: [at + insert.length, at + insert.length] })
    if (dictated.current) dictated.current.end = at + insert.length
  }

  function obey(command: Exclude<Command, 'stop'>) {
    const area = body.current
    if (into.current !== 'body' || !area) return
    if (command === 'delete') {
      const last = said.current.pop()
      if (!last || area.value.slice(last.from, last.from + last.text.length) !== last.text) return
      if (dictated.current) dictated.current.words = Math.max(0, dictated.current.words - last.text.trim().split(/\s+/).length)
      return apply({ from: last.from, to: last.from + last.text.length, insert: '', select: [last.from, last.from] })
    }
    const at = area.selectionEnd
    const { remove, insert } = commandEdit(area.value.slice(0, at), command)
    said.current.push({ from: at - remove, text: insert })
    apply({ from: at - remove, to: at, insert, select: [at - remove + insert.length, at - remove + insert.length] })
    if (dictated.current) dictated.current.end = at - remove + insert.length
  }

  /** ⌘J right after dictating: what was just said goes to Write with AI, to come back without its ähms, in the user's way. */
  function tidy(done: { start: number; end: number } | null = undictate.current?.after === latest.current.text ? afterword : null) {
    if (!ai || !done || done.end <= done.start) return
    setAfterword(null)
    const given: Writing = { mode: 'selection', start: done.start, end: done.end, tidy: true }
    setWriteError(null)
    setWriting(given)
    write('', given, true)
  }

  // A reply by voice starts listening as it opens, once the caret is in it.
  useEffect(() => {
    if (listen) d.start()
  }, [])

  /**
   * Nothing written yet: no recipients, subject or files, and no text but a signature and what it quotes or forwards,
   * whichever account or address it goes from (picking another changes only that). A reply's or forward's recipients
   * and subject, as it opened with them, were not written either, nor is the quote below it. Words below the signature
   * were, and in a new message, a quote.
   */
  const isEmpty = (d: Draft) => {
    const answering = Boolean(initial.inReplyTo || initial.forwarding || initial.forward)
    const given = (field: 'to' | 'cc' | 'bcc' | 'subject') => !d[field] || (answering && d[field] === initial[field])
    const signature = signatureBlock(signatureOf(signatures, d.accountId, d.from))
    const text = signature ? d.text.replace(signature, '') : d.text
    return given('to') && given('cc') && given('bcc') && given('subject') && !d.attachments.length && (d.text.trim() === signature.trim() || !(answering ? ownText(text) : text).trim())
  }

  // A change to the message answers what was asked about it.
  useEffect(() => setAsking(null), [draft.text, draft.subject, draft.attachments])
  // Files sent anyway though too large are asked about again once there are others.
  useEffect(() => void waived.current.delete('size'), [draft.attachments])

  // How much the account's server takes, asked once there are files; undefined until it answers.
  const hasFiles = draft.attachments.length > 0
  const [largest, setLargest] = useState<{ accountId: string; largest: number | null }>()
  useEffect(() => {
    if (!hasFiles) return
    let stale = false
    largestOf(draft.accountId).then((l) => !stale && setLargest({ accountId: draft.accountId, largest: l }))
    return () => void (stale = true)
  }, [draft.accountId, hasFiles])
  const serverSaid = largest?.accountId === draft.accountId ? largest.largest : undefined
  const total = filesSize(draft.attachments, draft.text)
  const limit = filesLimit(serverSaid)
  const tooLarge = total > limit

  useEffect(() => {
    const timer = setTimeout(() => save(draft), 2000)
    return () => clearTimeout(timer)
  }, [draft])

  // Emptied again, what was kept goes, so that a quit leaves nothing to save to Drafts.
  const keptHere = useRef(Boolean(kept) && !isEmpty(initial))
  useEffect(() => {
    if (!kept) return
    const timer = setTimeout(() => done.current || (isEmpty(draft) ? keptHere.current && unkeep() : keep(draft)), 400)
    return () => clearTimeout(timer)
  }, [draft])

  /** Whether Drafts has older text of `d` than it is, or may have a save under way that does: told to whoever takes it up again. */
  const newerThanSaved = (d: Draft) => ((saved.current || inDrafts === 'saving') && contentOf(d) !== lastSaved.current) || undefined

  // As in Drafts, its password isn't kept.
  const keep = (d: Draft, open = true) => {
    keptHere.current = true
    return api('kept', { id: kept, draft: { ...d, protect: undefined, saved: saved.current, newer: newerThanSaved(d) }, open }).catch(() => {})
  }
  const unkeep = () => {
    keptHere.current = false
    return kept && api(`kept/${kept}`, undefined, 'DELETE').catch(() => {})
  }

  /**
   * Deletes the copy in Drafts of a draft all that was written is taken out of again, rather than save it empty, whichever
   * account it is from now; what is written after goes in a new one. One Drafts can't delete now goes the next time.
   */
  async function unsave() {
    if (!saved.current) return
    try {
      // With the ID it is kept by, for the server to forget the copies it saved of it.
      await api('drafts/discard', { ...saved.current, ...(kept && { kept }) })
      saved.current = undefined
      lastSaved.current = ''
      setInDrafts(null)
      setStatus('')
    } catch {}
  }

  /** Saves to Drafts, once what is being saved has been; `last` as the composer closes, after which nothing else is. */
  function save(d: Draft, last = false) {
    saving.current = saving.current.then(async () => {
      if (done.current && !last) return
      if (isEmpty(d)) return unsave()
      const content = contentOf(d)
      if (content === lastSaved.current) return
      setInDrafts('saving')
      try {
        // Encrypted only where the account has a certificate for the address it is from, as sending would be.
        // Its password is never saved: a draft is kept as it was written.
        saved.current = await api<Saved>('drafts', { ...d, ...(!certified(d) && { encrypt: undefined }), protect: undefined, saved: saved.current })
        lastSaved.current = content
        setInDrafts('saved')
        setStatus('')
      } catch (e) {
        const error = (e as Error).message
        setInDrafts(null)
        setStatus(kept ? computer(t('Kept on this Mac, not in Drafts: {error}', { error })) : t('Not saved: {error}', { error }))
      }
    })
    return saving.current
  }

  const set = (field: keyof Draft) => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setDraft((d) => ({ ...d, [field]: e.target.value }))
  const setAddress = (field: 'to' | 'cc' | 'bcc') => (value: string) => (setDraft((d) => ({ ...d, [field]: value })), setAddressError(''))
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

  // Mail from an address the account's certificate or PGP key is for goes signed, unless the account's settings or the user
  // say not (the certificate's, where it has both), and encrypted where the user says so.
  const own = accounts.find((a) => a.id === draft.accountId)
  const canSign = certified(draft)
  const signing = canSign && (draft.sign ?? (own?.smime ?? own?.pgp)!.sign)
  const toggleSign = () => canSign && setDraft((d) => ({ ...d, sign: !signing }))
  const encrypting = canSign && Boolean(draft.encrypt)
  const toggleEncrypt = () => canSign && setDraft(({ protect, ...d }) => ({ ...d, encrypt: !encrypting }))

  // The account's PGP key as a file, .asc, for people whose apps don't read the Autocrypt header it comes with: attached
  // for them to keep, or taken off again.
  const fromAddress = (draft.from ?? own?.email ?? '').toLowerCase()

  // Files too large to send go to the account's Drive or OneDrive, each with a link in the text in its place, as long as
  // the account allows it (the `uploads` permission). `inside`: a link only the organisation's people may open.
  const canShare = own?.kind === 'google' || own?.kind === 'microsoft'
  const cloud = own?.kind === 'microsoft' ? 'OneDrive' : 'Drive'
  const [unshared, setUnshared] = useState<{ error: string; access: boolean; files: Attachment[] } | null>(null)
  const [inside, setInside] = useState(false)

  /** The largest files first, until those left fit what the server takes. */
  function overLimit() {
    const going: Attachment[] = []
    let left = total
    for (const file of draft.attachments.filter((a) => !a.cid).sort((a, b) => b.size - a.size)) {
      if (left <= limit) break
      going.push(file)
      left -= file.size
    }
    return going
  }

  /** Puts `files` in the account's Drive or OneDrive, one at a time, each link going in above the signature as it comes. */
  async function shareAsLinks(files = overLimit()) {
    setAsking(null)
    setUnshared(null)
    setUploading((u) => [...u, ...files])
    for (const [i, file] of files.entries()) {
      try {
        const { link, scope } = await api<{ link: string; scope: 'anyone' | 'organization' }>('cloud/upload', { account: draft.accountId, filename: file.filename, contentType: file.contentType, content: file.content })
        if (scope === 'organization') setInside(true)
        setDraft((d) => {
          const at = ownEnd(d.text)
          const above = d.text.slice(0, at).trimEnd()
          const line = `[${file.filename.replace(/[[\]\\]/g, '\\$&')}](${link}) (${size(file.size)})`
          return { ...d, text: `${above}${above ? '\n\n' : ''}${line}${d.text.slice(at) || '\n'}`, attachments: d.attachments.filter((a) => a !== file) }
        })
      } catch (e) {
        const error = e as Error & { access?: string }
        setUnshared({ error: error.message, access: Boolean(error.access), files: files.slice(i) })
        setQueued(null)
        break
      } finally {
        setUploading((u) => u.filter((f) => f !== file))
      }
    }
  }
  const keyHere = Boolean(own?.pgp?.addresses.includes(fromAddress))
  const attachedKey = draft.attachments.find((a) => a.contentType === 'application/pgp-keys')
  async function toggleKey() {
    if (attachedKey) return setDraft((d) => ({ ...d, attachments: d.attachments.filter((a) => a !== attachedKey) }))
    const { key } = await api<{ key: string | null }>(`accounts/${draft.accountId}/pgp/public`).catch(() => ({ key: null }))
    if (key) setDraft((d) => ({ ...d, attachments: [...d.attachments, { filename: `${fromAddress}.asc`, contentType: 'application/pgp-keys', size: key.length, content: btoa(key) }] }))
  }

  // For people encryption can't reach, it can go password-protected instead, with a password made for it.
  const protecting = Boolean(draft.protect) && !encrypting
  const toggleProtect = () => setDraft(({ protect, ...d }) => (protecting ? d : { ...d, encrypt: false, protect: { password: newPassword() } }))
  // A read receipt asked for, to the address it goes from, which their mail app may send or not.
  const toggleReceipt = () => setDraft(({ receipt, ...d }) => (receipt ? d : { ...d, receipt: true }))
  const [copied, setCopied] = useState(false)
  const copyPassword = () => draft.protect && navigator.clipboard.writeText(draft.protect.password).then(() => setCopied(true))

  // While it is to be encrypted, why it can't be for some of its recipients, as the server says once they stop changing;
  // with a PGP key, it can look for theirs.
  const [unencryptable, setUnencryptable] = useState<{ problem: string; missing: string[] } | null>(null)
  const [looked, setLooked] = useState<'looking' | number>(0)
  const lockedTo = encrypting ? [draft.to, draft.cc, draft.bcc].flatMap(recipients).filter(isAddress).map(addressIn).join(',') : ''
  useEffect(() => {
    setUnencryptable(null)
    if (!lockedTo || looked === 'looking') return
    let stale = false
    const asking = setTimeout(() => {
      api<{ problem: string | null; missing: string[] }>(`encryption?account=${encodeURIComponent(draft.accountId)}&addresses=${encodeURIComponent(lockedTo)}`)
        .then(({ problem, missing }) => !stale && setUnencryptable(problem ? { problem, missing } : null))
        .catch(() => {})
    }, 300)
    return () => ((stale = true), clearTimeout(asking))
  }, [lockedTo, draft.accountId, looked])

  // Shared documents linked to in what was written that some recipients may not open, as the server says once the links
  // and recipients stop changing (the `files` permission).
  const [closed, setClosed] = useState<{ link: string; name: string | null; people: string[] }[]>([])
  const linked = useMemo(() => [...new Set([...ownText(draft.text).matchAll(/https:\/\/[^\s()<>[\]]+/g)].map((m) => m[0]))].join(' '), [draft.text])
  const everyone = [draft.to, draft.cc, draft.bcc].flatMap(recipients).filter(isAddress).map(addressIn).join(',')
  useEffect(() => {
    if (!linked || !everyone) return setClosed([])
    let stale = false
    const asking = setTimeout(() => {
      api<{ closed: typeof closed }>('links/access', { account: draft.accountId, links: linked.split(' '), recipients: everyone.split(',') })
        .then((r) => !stale && setClosed(r.closed))
        .catch(() => {})
    }, 800)
    return () => ((stale = true), clearTimeout(asking))
  }, [linked, everyone, draft.accountId])
  const closedText = (c: (typeof closed)[number]) => {
    const people = new Intl.ListFormat(locale(), { type: 'conjunction' }).format(c.people)
    return c.name ? t('“{name}” isn’t shared with {people}.', { people, name: c.name }) : t('The document linked to isn’t shared with {people}.', { people })
  }

  async function lookForKeys() {
    if (!unencryptable) return
    setLooked('looking')
    const { found } = await api<{ found: string[] }>('keys/lookup', { addresses: unencryptable.missing }).catch(() => ({ found: [] as string[] }))
    setStatus(found.length ? t('Found the key of {addresses}', { addresses: new Intl.ListFormat(locale(), { type: 'conjunction' }).format(found) }) : t('Found no key for them'))
    setLooked(Date.now())
  }

  /** Whether the account has a certificate or PGP key for the address the draft is from, which signs and encrypts it. */
  function certified(d: Draft) {
    const account = accounts.find((a) => a.id === d.accountId)
    const from = (d.from ?? account?.email ?? '').toLowerCase()
    return Boolean(account?.smime?.addresses.includes(from) || account?.pgp?.addresses.includes(from))
  }

  function addressed() {
    const entries = [draft.to, draft.cc, draft.bcc].flatMap(recipients)
    const wrong = entries.filter((e) => !isAddress(e))
    if (!entries.length) setAddressError(t('Add at least one recipient.'))
    else if (wrong.length) {
      const addresses = new Intl.ListFormat(locale(), { type: 'conjunction' }).format(wrong.map((w) => t('“{address}”', { address: w })))
      setAddressError(tn(wrong.length, '{addresses} isn’t an email address.', '{addresses} aren’t email addresses.', { addresses }))
    } else if (encrypting && unencryptable) setAddressError(t('It can’t be encrypted. {problem}', { problem: unencryptable.problem }))
    else return true
    return false
  }

  // A shared mailbox Exchange last refused to send from, sending from its own address: it may refuse again.
  const fromAccount = accounts.find((a) => a.id === draft.accountId)
  const refused = fromAccount?.sendRefused && (!draft.from || draft.from.toLowerCase() === fromAccount.email) ? fromAccount : undefined

  /**
   * A shared mailbox that refused the last message, an address nobody reads, files more than the server takes, a file the
   * text speaks of with none attached, then a missing subject: what to ask about before sending, if anything.
   */
  function concern(): Asking['about'] | undefined {
    if (!waived.current.has('refused') && refused) return 'refused'
    if (!waived.current.has('noreply') && noReply.length) return 'noreply'
    const attached = draft.attachments.some((a) => !a.cid) || arriving.length > 0
    if (!waived.current.has('size') && tooLarge && !uploading.length) return 'size'
    if (!waived.current.has('attachment') && !attached && mentionsAttachment(draft.text)) return 'attachment'
    if (!waived.current.has('documents') && closed.length) return 'documents'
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
    if (asking.then === 'send') send(asking.done)
    else later()
  }

  /** The largest file attached, which goes first when they are too large. */
  function removeLargest() {
    setAsking(null)
    const files = draft.attachments.filter((a) => !a.cid)
    const largestFile = files.reduce((a, b) => (b.size > a.size ? b : a), files[0])
    setDraft((d) => ({ ...d, attachments: d.attachments.filter((a) => a !== largestFile) }))
    body.current?.focus()
  }

  /** Back to writing, where what was asked about can be put right. */
  function backTo(where: 'body' | 'subject' | 'files') {
    setAsking(null)
    // Keys go on working in the composer once the file picker closes.
    const field = where === 'subject' ? subject : body
    field.current?.focus()
    if (where === 'files') files.current?.click()
  }

  /** Sends, and with `done` marks the conversation it answers done as it goes. */
  function send(done = false) {
    if (!addressed()) return
    const about = concern()
    if (about) return setAsking({ about, then: 'send', done })
    if (arriving.length || uploading.length) return setQueued({ then: 'send', done })
    if (done && onSendAndDone) onSendAndDone(...going())
    else onSend(...going())
  }

  function sendLater(at: Date) {
    if (arriving.length || uploading.length) return setQueued({ then: 'later', at })
    const [d, saved] = going()
    onSendLater(d, at, saved)
  }

  /**
   * The draft as it goes, at once: nothing more is saved to Drafts, which sending empties, while this Mac keeps it until
   * it has gone; and the copy in Drafts a save already under way makes, once it is made.
   */
  function going(): [Draft, Promise<Saved | undefined>] {
    done.current = true
    if (kept) keep(draft)
    const d = named({ ...draft, ...(canSign && { sign: signing }), encrypt: encrypting || undefined, protect: protecting ? draft.protect : undefined, saved: saved.current, newer: newerThanSaved(draft) })
    return [d, saving.current.then(() => saved.current)]
  }

  /** Saved, and on in a window of its own. */
  async function popOut() {
    if (!onPopOut) return
    if (arriving.length) return setQueued({ then: 'window' })
    await save(draft)
    done.current = true
    if (kept) await keep(draft)
    onPopOut({ ...draft, saved: saved.current })
  }

  // Snippets and templates: `;` and the start of a name, at the start of a word, offers those with that name.
  const startsWith = (name: string) => typing && fold(name).startsWith(fold(typing.name))
  const offered: Offer[] = typing
    ? [...snippets.filter((s) => startsWith(s.name)).map((snippet) => ({ snippet })), ...templates.filter((template) => startsWith(template.name)).map((template) => ({ template }))].slice(0, 6)
    : []

  function notice(area: RichText) {
    const at = area.selectionStart
    const typed = at === area.selectionEnd && (snippets.length || templates.length) ? area.value.slice(0, at).match(/(?:^|\s);([\p{L}\p{N}_-]*)$/u) : null
    setTyping(typed ? { start: at - typed[1].length - 1, end: at, name: typed[1] } : null)
    if (typed?.[1] !== typing?.name) setChoice(0)
  }

  function insert(offer: Offer) {
    if (!typing) return
    if ('template' in offer) return applyTemplate(offer.template.id, typing)
    // {first_name} waits for a recipient, if there is none yet, as a template's does.
    const text = draft.to ? withFirstName(offer.snippet.text, draft.to) : offer.snippet.text
    setDraft((d) => ({ ...d, text: d.text.slice(0, typing.start) + text + d.text.slice(typing.end) }))
    caret.current = [typing.start + text.length, typing.start + text.length]
    setTyping(null)
  }

  /**
   * A template in place of the `;` typed: its text there, its files added, and its recipients and subject where the
   * draft has none yet. {first_name} waits for a recipient, if there is none yet.
   */
  async function applyTemplate(id: string, at: Typing) {
    setTyping(null)
    let template: Template
    try {
      template = await api<Template>(`templates/${encodeURIComponent(id)}`)
    } catch (e) {
      return setError((e as Error).message)
    }
    const to = latest.current.to || template.to
    const text = to ? withFirstName(template.text, to) : template.text
    if (template.cc || template.bcc) setCopies(true)
    setDraft((d) => ({
      ...d,
      to: d.to || template.to,
      cc: d.cc || template.cc,
      bcc: d.bcc || template.bcc,
      subject: d.subject || template.subject,
      text: d.text.slice(0, at.start) + text + d.text.slice(at.end),
      attachments: [...d.attachments, ...template.attachments],
    }))
    caret.current = [at.start + text.length, at.start + text.length]
  }

  /** Saves what is written as a template, without the signature, which a message from it gets as any other does. */
  async function saveTemplate(name: string) {
    if (!onSaveTemplate || !name.trim()) return
    setNaming(null)
    body.current?.focus()
    const { quote, inReplyTo, references, forwarding, forward, saved, remind, ...rest } = draft
    try {
      await onSaveTemplate(name, { ...rest, text: swapSignature(draft.text, signatureOf(signatures, draft.accountId, draft.from), undefined).trimEnd() })
      setStatus(t('Saved as the template ;{name}', { name: name.trim().replace(/^;+/, '').replace(/\s+/g, '-') }))
    } catch (e) {
      setError((e as Error).message)
    }
  }

  /** Makes an edit as typing would, so ⌘Z takes it back. */
  function apply(edit: Edit) {
    const area = body.current
    if (!area) return
    area.focus()
    area.apply(edit)
  }

  // Find and replace in the text: ⌘F finds, ⌘⌥F replaces too. What was looked for stays for the next time it opens.
  const [findBar, setFindBar] = useState<'find' | 'replace' | null>(null)
  const [finding, setFinding] = useState({ query: '', replacement: '', matchCase: false })
  const [current, setCurrent] = useState(0)
  const [replaced, setReplaced] = useState<number | null>(null)
  const findField = useRef<HTMLInputElement>(null)
  const replaceField = useRef<HTMLInputElement>(null)
  // Where the caret was as the bar opened: what is typed finds from there.
  const findFrom = useRef(0)
  const focusing = useRef<'find' | 'replace' | null>(null)
  // Find looks in the text as it shows, not in the Markdown it is kept as.
  const shownText = useMemo(() => (findBar ? textOf(draft.text) : ''), [findBar, draft.text])
  const matches = useMemo(() => (findBar ? matchesIn(shownText, finding.query, finding.matchCase) : []), [findBar, shownText, finding.query, finding.matchCase])
  const match = matches.length ? Math.min(current, matches.length - 1) : -1
  const found = useMemo(() => (findBar ? { ranges: matches, current: match } : null), [findBar, matches, match])

  /** Opens the bar, or goes to it, with what is selected in the text, if on one line, to look for. */
  function openFind(bar: 'find' | 'replace') {
    const area = body.current
    const text = area?.text ?? ''
    const [selectionStart, selectionEnd] = area?.textSelection ?? [0, 0]
    const selected = text.slice(selectionStart, selectionEnd)
    const query = selected && !selected.includes('\n') && document.activeElement === area ? selected : finding.query
    if (!findBar) findFrom.current = selectionStart
    setFinding((f) => ({ ...f, query }))
    // Open already, it stays on the match it shows.
    if (!findBar || query !== finding.query) setCurrent(nearest(matchesIn(text, query, finding.matchCase), findFrom.current))
    setReplaced(null)
    setFindBar((open) => (open === 'replace' ? open : bar))
    focusing.current = bar
  }

  useLayoutEffect(() => {
    const field = focusing.current === 'replace' ? replaceField.current : focusing.current === 'find' ? findField.current : null
    if (!field) return
    focusing.current = null
    field.focus()
    field.select()
  })

  function look(change: Partial<typeof finding>) {
    const next = { ...finding, ...change }
    setFinding(next)
    setReplaced(null)
    if ('query' in change || 'matchCase' in change) setCurrent(nearest(matchesIn(shownText, next.query, next.matchCase), findFrom.current))
  }

  /** ⌘G and ↵ go to the next match, ⌘⇧G and ⇧↵ to the one before, round again at the ends. */
  function go(step: 1 | -1) {
    if (!matches.length) return
    setCurrent((match + step + matches.length) % matches.length)
  }

  // The match gone to is selected in the text, while the bar has the keys; the editor scrolls to it.
  useEffect(() => {
    const area = body.current
    if (!area || match < 0 || document.activeElement === area) return
    area.selectText(...matches[match])
  }, [matches, match])

  /** Puts the replacement in place of the match shown, as typing would, and goes on to the next. */
  function replace() {
    if (match < 0 || running) return
    const edit = replaceOne(matches, match, finding.replacement)
    const text = shownText.slice(0, edit.from) + edit.insert + shownText.slice(edit.to)
    body.current?.replaceText([edit])
    setCurrent(nearest(matchesIn(text, finding.query, finding.matchCase), edit.select[0]))
    replaceField.current?.focus()
  }

  /** ⌥↵: every match at once, each keeping how it is formatted, which one ⌘Z takes back. */
  function replaceEvery() {
    if (running || !matches.length) return
    body.current?.replaceText(matches.map(([from, to]) => ({ from, to, insert: finding.replacement })))
    setReplaced(matches.length)
    replaceField.current?.focus()
  }

  /** Esc: back to writing, with the match shown selected. */
  function closeFind() {
    const at = matches[match]
    setFindBar(null)
    setReplaced(null)
    body.current?.focus()
    if (at) body.current?.selectText(...at)
  }

  function onFindKey(e: KeyboardEvent<HTMLInputElement>) {
    const command = e.metaKey || e.ctrlKey
    if (e.key === 'Enter' && !command && e.currentTarget === replaceField.current) (e.altKey ? replaceEvery : replace)()
    else if (e.key === 'Enter' && !command) go(e.shiftKey ? -1 : 1)
    else if (e.key === 'Escape') closeFind()
    // ⌘↵, ⌘G and the composer's other keys still work from here.
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  /** Keys in the text, before the editor's own (which format it: Editor.tsx). */
  function onBodyKey(e: globalThis.KeyboardEvent) {
    // ⌘Z once dictation has stopped takes back all it wrote, while the text is still as it left it.
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && d.phase === 'idle' && undictate.current?.after === draft.text) {
      e.preventDefault()
      e.stopPropagation()
      const { before } = undictate.current
      undictate.current = null
      setAfterword(null)
      return setDraft((d) => ({ ...d, text: before }))
    }
    // ⌘Z right after AI wrote puts back what was there.
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && unwrite.current?.after === draft.text) {
      e.preventDefault()
      e.stopPropagation()
      const { before } = unwrite.current
      unwrite.current = null
      return setDraft((d) => ({ ...d, text: before }))
    }
    if (!offered.length || e.metaKey || e.ctrlKey) return
    if (e.key === 'ArrowDown') setChoice((i) => (i + 1) % offered.length)
    else if (e.key === 'ArrowUp') setChoice((i) => (i - 1 + offered.length) % offered.length)
    else if (e.key === 'Enter' || e.key === 'Tab') insert(offered[choice] ?? offered[0])
    else if (e.key === 'Escape') setTyping(null)
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  /**
   * Closing keeps the draft in Drafts. One Drafts cannot take now, as offline, is kept on this Mac, and goes to Drafts
   * once it can.
   */
  async function close() {
    if (arriving.length) return setQueued({ then: 'close' })
    const d = latest.current
    done.current = true
    // A window of its own closes as soon as it has handed the draft to be kept on this Mac, which saves it to Drafts.
    // Emptied, it is no draft: the server lets its copy in Drafts go, one a save under way makes too.
    if (windowed && kept) {
      if (isEmpty(d)) await Promise.all([unkeep(), api('drafts/discard', { ...saved.current, kept }).catch(() => {})])
      else await (contentOf(d) === lastSaved.current ? unkeep() : keep(d, false))
      return onClose()
    }
    const stored = save(d, true).then(async (): Promise<Stored> => {
      // An empty one is no draft, and nothing of it is kept on this Mac.
      const inDrafts = contentOf(d) === lastSaved.current || isEmpty(d)
      if (inDrafts) unkeep()
      else if (kept) await keep(d, false)
      return inDrafts || !kept ? { saved: saved.current } : { saved: saved.current, kept: true }
    })
    onClose(stored)
  }

  /** Puts what Share availability made where the caret is, on a line of its own. */
  function shareIn(text: string, id: string) {
    shared.current.push(id)
    setSharing(false)
    const area = body.current
    const from = area?.selectionStart ?? draft.text.length
    const to = area?.selectionEnd ?? from
    const before = draft.text.slice(0, from)
    const insert = `${before && !before.endsWith('\n') ? '\n' : ''}${text}\n`
    apply({ from, to, insert, select: [from + insert.length, from + insert.length] })
  }

  function discard() {
    if (isEmpty(draft)) return discarded()
    setDiscarding(true)
  }

  /** Closes at once; the server lets the copy in Drafts go, once a save of it under way has made the newest. */
  async function discarded() {
    done.current = true
    const copy = kept ? api('drafts/discard', { ...saved.current, kept }) : saving.current.then(() => saved.current && api('drafts/discard', saved.current))
    const links = shared.current.map((id) => api(`booking/links/${encodeURIComponent(id)}`, undefined, 'DELETE'))
    // In a window of its own, which closes with it, once the server has them.
    const asked = Promise.all([copy, ...links, unkeep()]).catch(() => {})
    if (windowed) await asked
    onClose()
  }

  async function attach(list: FileList | File[] | null) {
    const added = await Promise.all([...(list ?? [])].map(read))
    setDraft((d) => ({ ...d, attachments: [...d.attachments, ...added] }))
  }

  /** A shared document's name, for its address pasted alone, as the account it is from may see it; null for any other. */
  const documentName = (url: string) =>
    api<{ name: string | null }>(`links/name?account=${encodeURIComponent(draft.accountId)}&url=${encodeURIComponent(url)}`)
      .then(({ name }) => name)
      .catch(() => null)

  // Images put in the text, which show before the draft has them.
  const pictures = useRef(new Map<string, string>())
  const imageSrc = (src: string) => {
    if (pictures.current.has(src)) return pictures.current.get(src)
    const file = latest.current.attachments.find((a) => a.cid && `cid:${a.cid}` === src)
    return file?.content ? `data:${file.contentType};base64,${file.content}` : undefined
  }

  /** Images pasted or dropped into the text go where the caret is, where they show; other files are attached. */
  async function putIn(list: FileList | File[], area: RichText) {
    const all = [...list]
    const images = all.filter((f) => f.type.startsWith('image/'))
    if (all.length > images.length) attach(all.filter((f) => !images.includes(f)))
    if (!images.length) return
    const { selectionStart: from, selectionEnd: to } = area
    const added = await Promise.all(images.map(async (f) => ({ ...(await read(f)), cid: `${crypto.randomUUID()}@dispatch` })))
    setDraft((d) => ({ ...d, attachments: [...d.attachments, ...added] }))
    for (const a of added) pictures.current.set(`cid:${a.cid}`, `data:${a.contentType};base64,${a.content}`)
    const insert = added.map((a) => `![${a.filename.replace(/[[\]]/g, '')}](cid:${a.cid})`).join('\n')
    apply({ from, to, insert, select: [from + insert.length, from + insert.length] })
  }

  function onKeyDown(e: KeyboardEvent) {
    // ⌘D dictates, and while it listens, Esc stops it rather than closing the message.
    if (!writing && d.key(e)) return e.preventDefault(), e.stopPropagation()
    if (d.phase !== 'idle' && e.key === 'Escape') return e.preventDefault(), e.stopPropagation(), d.stop()
    // ⌘J just after dictating tidies up what was said.
    if (ai && afterword && e.key.toLowerCase() === 'j' && (e.metaKey || e.ctrlKey) && !e.shiftKey) return e.preventDefault(), e.stopPropagation(), tidy()
    // While asking, ↵ presses the button it is on, ⌘↵ sends anyway, as it would have sent, and Esc goes back to writing.
    if (asking && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) anyway()
    else if (asking && e.key === 'Escape') backTo('body')
    else if (naming !== null && e.key === 'Escape') (setNaming(null), body.current?.focus())
    else if (e.code === 'KeyF' && (e.metaKey || e.ctrlKey) && !e.shiftKey) openFind(e.altKey ? 'replace' : 'find')
    else if (e.code === 'KeyG' && (e.metaKey || e.ctrlKey) && !e.altKey) findBar ? go(e.shiftKey ? -1 : 1) : openFind('find')
    else if (findBar && e.key === 'Escape') closeFind()
    else if (e.key.toLowerCase() === 'o' && (e.metaKey || e.ctrlKey) && e.shiftKey && onPopOut) popOut()
    else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && e.shiftKey) later()
    else if (e.key.toLowerCase() === 'h' && (e.metaKey || e.ctrlKey) && e.shiftKey) setPicking('remind')
    else if (ai && e.key.toLowerCase() === 'j' && (e.metaKey || e.ctrlKey) && !e.shiftKey) openWriting()
    else if (e.key.toLowerCase() === 's' && (e.metaKey || e.ctrlKey) && e.shiftKey && canSign) toggleSign()
    else if (e.key.toLowerCase() === 'e' && (e.metaKey || e.ctrlKey) && e.shiftKey && canSign) toggleEncrypt()
    else if (e.key.toLowerCase() === 'l' && (e.metaKey || e.ctrlKey) && e.shiftKey) toggleProtect()
    else if (e.key.toLowerCase() === 'r' && (e.metaKey || e.ctrlKey) && e.shiftKey) toggleReceipt()
    else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && e.altKey && onSendAndDone) send(true)
    else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send()
    else if (e.key === 'Escape') close()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  // Files dragged anywhere over it light it up, and dropped, are attached; images dropped into the text go in it instead.
  const [filesOver, setFilesOver] = useState(false)
  const dropping = {
    onDragOver: (e: DragEvent) => {
      if (!carriesFiles(e)) return
      e.preventDefault()
      e.stopPropagation()
      setFilesOver(true)
    },
    onDragLeave: (e: DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setFilesOver(false),
    onDrop: (e: DragEvent) => {
      if (!carriesFiles(e)) return
      e.preventDefault()
      e.stopPropagation()
      setFilesOver(false)
      attach(e.dataTransfer.files)
    },
  }

  return (
    <div className={windowed ? 'window-scrim' : 'scrim'} {...dropping}>
      <div className={['composer', windowed && 'windowed', filesOver && 'files-over'].filter(Boolean).join(' ')} data-drop={t('Drop to attach')} onKeyDown={onKeyDown}>
        {!windowed && (
          <div className="composer-head">
            <span>{draft.subject || t('New message')}</span>
            <span className="composer-head-actions">
              {onPopOut && (
                <button className="icon" onClick={popOut} title={`${t('Open in its own window')}  ${shown('⌘⇧O')}`} aria-label={t('Open in its own window')}>
                  <SquareArrowOutUpRight size={15} />
                </button>
              )}
              <button className="icon" onClick={close} title={`${t('Close and keep the draft')}  Esc`}>
                <X size={16} />
              </button>
            </span>
          </div>
        )}
        {senders.length > 1 && (
          <label className="field">
            <span>{t('From')}</span>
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
          <span>{t('To')}</span>
          <AddressInput label={t('To')} value={draft.to} onChange={setAddress('to')} autoFocus={!initial.to} />
          {!copies && (
            <button className="link" onClick={() => setCopies(true)}>
              {t('Cc Bcc')}
            </button>
          )}
        </label>
        {copies && (
          <>
            <label className="field">
              <span>{t('Cc')}</span>
              <AddressInput label={t('Cc')} value={draft.cc} onChange={setAddress('cc')} />
            </label>
            <label className="field">
              <span>{t('Bcc')}</span>
              <AddressInput label={t('Bcc')} value={draft.bcc} onChange={setAddress('bcc')} />
            </label>
          </>
        )}
        <label className="field">
          <span>{t('Subject')}</span>
          <input ref={subject} value={draft.subject} onChange={set('subject')} spellCheck={spellcheck} />
        </label>
        {writing && <WriteBar mode={writing.mode} running={running} error={writeError} onAsk={(instruction) => write(instruction)} onClose={closeWriting} voice={voice} tidying={writing.tidy} />}
        {findBar && (
          <div className="find-bar" role="search" aria-label={findBar === 'replace' ? t('Find and replace') : t('Find')}>
            <TextSearch size={15} />
            <input ref={findField} value={finding.query} onChange={(e) => look({ query: e.target.value })} onKeyDown={onFindKey} placeholder={t('Find')} aria-label={t('Find')} spellCheck={false} />
            <span className="muted small nowrap" aria-live="polite">
              {replaced !== null
                ? tn(replaced, 'Replaced one', 'Replaced {n}', { n: replaced })
                : finding.query && (matches.length ? t('{n} of {count}', { n: match + 1, count: matches.length }) : t('Not found'))}
            </span>
            <span className="find-actions">
              <button className="icon small" aria-pressed={finding.matchCase} aria-label={t('Match case')} title={t('Match case')} onMouseDown={(e) => e.preventDefault()} onClick={() => look({ matchCase: !finding.matchCase })}>
                <CaseSensitive size={15} />
              </button>
              <button className="icon small" aria-label={t('Previous match')} title={`${t('Previous match')}  ${shown('⌘⇧G')}`} disabled={!matches.length} onMouseDown={(e) => e.preventDefault()} onClick={() => go(-1)}>
                <ChevronUp size={15} />
              </button>
              <button className="icon small" aria-label={t('Next match')} title={`${t('Next match')}  ${shown('⌘G')}`} disabled={!matches.length} onMouseDown={(e) => e.preventDefault()} onClick={() => go(1)}>
                <ChevronDown size={15} />
              </button>
              {findBar === 'find' && (
                <button className="ghost small" onClick={() => openFind('replace')} title={shown('⌘⌥F')}>
                  {t('Replace')}
                </button>
              )}
              <button className="icon small" aria-label={t('Close')} title={`${t('Close')}  Esc`} onClick={closeFind}>
                <X size={14} />
              </button>
            </span>
            {findBar === 'replace' && (
              <div className="find-replace">
                <input ref={replaceField} value={finding.replacement} onChange={(e) => look({ replacement: e.target.value })} onKeyDown={onFindKey} placeholder={t('Replace with')} aria-label={t('Replace with')} spellCheck={spellcheck} />
                <button className="ghost small" disabled={match < 0 || running} onClick={replace}>
                  {t('Replace')} <kbd>↵</kbd>
                </button>
                <button className="ghost small" disabled={!matches.length || running} onClick={replaceEvery}>
                  {t('Replace all')} <kbd>{shown('⌥↵')}</kbd>
                </button>
              </div>
            )}
          </div>
        )}
        <div className="composer-text">
          <Editor
            areaRef={(area) => (body.current = area)}
            value={draft.text}
            onChange={(text) => setDraft((d) => ({ ...d, text }))}
            onSelect={notice}
            onKeyDown={onBodyKey}
            label={t('Message')}
            spellCheck={spellcheck}
            readOnly={running}
            found={found}
            imageSrc={imageSrc}
            nameOf={documentName}
            onFiles={(files, area) => (setFilesOver(false), putIn(files, area))}
            onBlur={() => setTyping(null)}
            onMouseDown={(e, area) => {
              if (placed.current) return
              // The first click lands above the signature too, wherever in the body it was.
              e.preventDefault()
              area.focus()
            }}
            onFocus={(area) => {
              if (placed.current) return
              placed.current = true
              area.setSelectionRange(0, 0)
            }}
            placeholder={[
              t('Write your message…'),
              (snippets.length || templates.length) && (templates.length ? t('Type ; for a snippet or template.') : t('Type ; for a snippet.')),
              ai && shown(t('⌘J writes it with AI.')),
              d.usable && shown(t('⌘D dictates.')),
            ]
              .filter(Boolean)
              .join(' ')}
          />
        </div>
        {draft.quote && (
          <div className="quoted">
            <button className="ghost small" onClick={() => setShowQuote((shown) => !shown)} aria-expanded={showQuote}>
              <Quote size={14} /> {showQuote ? t('Hide the quoted message') : t('Quoted message')}
            </button>
            <button className="icon small" aria-label={t('Leave out the quoted message')} title={t('Leave out the quoted message')} onClick={() => setDraft(({ quote, ...d }) => d)}>
              <X size={12} />
            </button>
            {showQuote && <MailFrame html={draft.quote} remote={false} dark={dark} />}
          </div>
        )}
        {offered.length > 0 && (
          <div className="snippets" role="listbox">
            {offered.map((offer, i) => (
              <div
                key={`${'template' in offer ? 'template' : 'snippet'} ${nameOf(offer)}`}
                role="option"
                aria-selected={i === choice}
                className="snippet-choice"
                data-selected={i === choice || undefined}
                onMouseDown={(e) => (e.preventDefault(), insert(offer))}
                onMouseEnter={() => setChoice(i)}
              >
                <strong>;{nameOf(offer)}</strong>
                {'template' in offer ? (
                  <>
                    <span className="tag">
                      <LayoutTemplate size={12} /> {t('Template')}
                    </span>
                    <span className="muted">{[offer.template.subject, offer.template.text.replace(/\s+/g, ' ')].filter(Boolean).join(' · ')}</span>
                    {offer.template.attachments.some((a) => !a.cid) && (
                      <span className="muted small nowrap">
                        <Paperclip size={12} /> {offer.template.attachments.filter((a) => !a.cid).length}
                      </span>
                    )}
                  </>
                ) : (
                  <span className="muted">{offer.snippet.text.replace(/\s+/g, ' ')}</span>
                )}
              </div>
            ))}
          </div>
        )}
        {(draft.attachments.some((a) => !a.cid) || arriving.length > 0) && (
          <div className="files">
            {arriving.map((name, i) => (
              <span key={`arriving ${i}`} className="file arriving" title={t('Attaching…')}>
                <span className="spinner inline" /> {name}
              </span>
            ))}
            {draft.attachments.map((a, i) => !a.cid && (
              <span
                key={i}
                className={uploading.includes(a) ? 'file arriving' : 'file'}
                title={uploading.includes(a) ? t('Putting it in your {cloud}…', { cloud }) : undefined}
                onContextMenu={(e) => (e.preventDefault(), setFileMenu({ x: e.clientX, y: e.clientY, at: i }))}
              >
                {uploading.includes(a) ? <span className="spinner inline" /> : <Paperclip size={14} />} {a.filename}
                <button
                  className="icon small"
                  aria-label={t('Remove {file}', { file: a.filename })}
                  title={t('Remove')}
                  onClick={() => setDraft((d) => ({ ...d, attachments: d.attachments.filter((_, j) => j !== i) }))}
                >
                  <X size={12} />
                </button>
              </span>
            ))}
            {total > 0 && <span className={tooLarge ? 'files-total over' : 'files-total'}>{size(total)}</span>}
          </div>
        )}
        {tooLarge && (
          <div className="note unencryptable too-large">
            {serverSaid
              ? t('The attachments come to {size}, more than {account} can send: up to {limit}.', { size: size(total), account: fromAddress, limit: size(limit) })
              : t('The attachments come to {size}; most mail servers take up to {limit}.', { size: size(total), limit: size(limit) })}{' '}
            {canShare ? t('Remove some, or share them as links to your {cloud}.', { cloud }) : t('Remove some, or share them as a link.')}
            {canShare && !uploading.length && (
              <button className="link" onClick={() => shareAsLinks()}>
                {tn(overLimit().length, 'Share it as a link', 'Share them as links')}
              </button>
            )}
          </div>
        )}
        {unshared && (
          <div className="note unencryptable">
            {t('Couldn’t put it in your {cloud}: {error}', { cloud, error: unshared.error })}
            {unshared.access && own ? (
              <AllowAccess account={own} permission="uploads" onAllowed={() => shareAsLinks(unshared.files)} />
            ) : (
              <button className="link" onClick={() => shareAsLinks(unshared.files)}>
                {t('Try again')}
              </button>
            )}
          </div>
        )}
        {closed.length > 0 && (
          <div className="note unencryptable closed-documents">
            {closed.map((c) => (
              <span key={c.link}>
                {closedText(c)}{' '}
                <button className="link" onClick={() => void window.open(c.link, '_blank', 'noreferrer')}>
                  {t('Open it to share it')}
                </button>
              </span>
            ))}
          </div>
        )}
        {exposed && (
          <div className="note unencryptable exposed">
            {tn(exposed.addresses.size, '{n} person from {group} will see the others’ addresses.', '{n} people from {group} will see each other’s addresses.', { group: exposed.group.name })}
            <button className="link" onClick={moveToBcc}>
              {t('Move to Bcc')}
            </button>
            <button className="link" onClick={() => setExposureSettled(true)}>
              {t('Leave them')}
            </button>
          </div>
        )}
        {inside && <div className="note unencryptable">{t('Your organisation allows no links for anyone, so only its people can open them.')}</div>}
        {fileMenu && (
          <ContextMenu
            x={fileMenu.x}
            y={fileMenu.y}
            items={[
              { id: 'file-remove', label: t('Remove attachment'), group: '', run: () => setDraft((d) => ({ ...d, attachments: d.attachments.filter((_, j) => j !== fileMenu.at) })) },
              ...(canShare && !uploading.includes(draft.attachments[fileMenu.at])
                ? [{ id: 'file-share', label: t('Share as a link to your {cloud}', { cloud }), group: '', run: () => void shareAsLinks([draft.attachments[fileMenu.at]]) }]
                : []),
            ]}
            onClose={() => setFileMenu(null)}
          />
        )}
        {(addressError || error) && <div className="error">{addressError || error}</div>}
        {encrypting && unencryptable && !addressError && (
          <div className="note unencryptable">
            {unencryptable.problem}
            {own?.pgp && (
              <button className="link" onClick={lookForKeys}>
                {t('Look for their keys')}
              </button>
            )}
            <button className="link" onClick={toggleProtect}>
              {t('Protect it with a password instead')}
            </button>
          </div>
        )}
        {draft.encrypt && !canSign && (
          <div className="note unencryptable">
            {t('It won’t be encrypted: there is no certificate or key for {address}, so what it quotes goes out readable.', { address: fromAddress })}
          </div>
        )}
        {protecting && (
          <div className="protected">
            <FileLock size={15} />
            <div>
              <p>
                {tx('Its text and files go in files that open with {password}', { password: <strong className="password">{draft.protect!.password}</strong> })}
                <button className="link" onClick={copyPassword}>
                  {copied ? t('Copied') : t('Copy')}
                </button>
              </p>
              <p className="muted small">{t('Send the password another way, by text or call. Dispatch doesn’t keep it; your copy in Sent needs it too.')}</p>
            </div>
          </div>
        )}
        {encrypting && looked === 'looking' && <div className="note unencryptable">{t('Looking for their keys…')}</div>}
        {naming !== null && (
          <form className="ask" aria-label={t('Save as template')} onSubmit={(e) => (e.preventDefault(), saveTemplate(naming))}>
            <LayoutTemplate size={15} />
            <label className="template-name">
              <span>{t('Save as the template ;')}</span>
              <input autoFocus value={naming} onChange={(e) => setNaming(e.target.value)} placeholder={t('name')} spellCheck={false} aria-label={t('Template name')} />
            </label>
            <span className="ask-actions">
              <span className="muted small">{tx('{key} to keep writing', { key: <kbd key="key">Esc</kbd> })}</span>
              <button className="primary" type="submit" disabled={!naming.trim()}>
                {t('Save')} <kbd>↵</kbd>
              </button>
            </span>
          </form>
        )}
        {asking && (
          <div
            key={asking.about}
            className="ask"
            role="alertdialog"
            aria-label={
              asking.about === 'refused'
                ? t('Sending was refused')
                : asking.about === 'noreply'
                  ? t('No-reply address')
                : asking.about === 'attachment'
                  ? t('No attachment')
                  : asking.about === 'size'
                    ? t('Attachments too large')
                    : asking.about === 'documents'
                      ? t('Documents not shared')
                      : t('No subject')
            }
          >
            {asking.about === 'refused' ? (
              <ShieldOff size={15} />
            ) : asking.about === 'noreply' ? (
              <MailX size={15} />
            ) : asking.about === 'subject' ? (
              <TextCursorInput size={15} />
            ) : asking.about === 'documents' ? (
              <Link2 size={15} />
            ) : (
              <Paperclip size={15} />
            )}
            <span>
              {asking.about === 'refused'
                ? t('Exchange refused your last message from {address}: your organisation hadn’t let you send from it. If an admin has since, it goes.', { address: refused?.email ?? '' })
                : asking.about === 'noreply'
                ? tn(noReply.length, '{addresses} takes no replies.', '{addresses} take no replies.', { addresses: noReply.join(', ') })
                : asking.about === 'attachment'
                ? t('The message mentions an attachment, but nothing is attached.')
                : asking.about === 'size'
                  ? t('The attachments come to {size}, more than {limit}: it may come back undelivered.', { size: size(total), limit: size(limit) })
                  : asking.about === 'documents'
                    ? closed.map(closedText).join(' ')
                    : t('The message has no subject.')}
            </span>
            <span className="ask-actions">
              <span className="muted small">{tx('{key} to keep writing', { key: <kbd key="key">Esc</kbd> })}</span>
              {asking.about === 'size' ? (
                <>
                  <button className="ghost" onClick={removeLargest}>
                    <X size={15} /> {t('Remove the largest')}
                  </button>
                  {canShare && (
                    <button className="ghost" onClick={() => shareAsLinks()}>
                      <Link2 size={15} /> {tn(overLimit().length, 'Share it as a link', 'Share them as links')}
                    </button>
                  )}
                </>
              ) : asking.about === 'documents' ? (
                <button className="ghost" onClick={() => void window.open(closed[0].link, '_blank', 'noreferrer')}>
                  <SquareArrowOutUpRight size={15} /> {t('Open it to share it')}
                </button>
              ) : asking.about === 'refused' ? null : asking.about === 'noreply' ? (
                <button className="ghost" onClick={removeNoReply}>
                  <X size={15} /> {tn(noReply.length, 'Remove it', 'Remove them')}
                </button>
              ) : asking.about === 'attachment' ? (
                <button className="ghost" onClick={() => backTo('files')}>
                  <Paperclip size={15} /> {t('Add attachment')}
                </button>
              ) : (
                <button className="ghost" onClick={() => backTo('subject')}>
                  {t('Add subject')}
                </button>
              )}
              <button className="primary" autoFocus onClick={anyway}>
                {asking.then === 'send' ? t('Send anyway') : t('Send later anyway')} <kbd>↵</kbd>
              </button>
            </span>
          </div>
        )}
        <DictationStrip d={d} voice={voice} after={afterword && <Dictated words={afterword.words} onTidy={ai ? () => tidy() : undefined} />} onVoice={onVoice} onSetup={onVoiceSettings} />
        <div className="composer-foot">
          <button className="primary" onClick={() => send()}>
            {t('Send')} <kbd>{shown('⌘↵')}</kbd>
          </button>
          {onSendAndDone && <Action icon={<CheckCheck size={15} />} label={t('Send and mark done')} tip={t('Send, and mark the conversation done')} keys="⌘⌥↵" onClick={() => send(true)} />}
          <Action icon={<Clock size={15} />} label={t('Later')} tip={t('Send later')} keys="⌘⇧↵" onClick={later} />
          {draft.remind ? (
            <span className="reminder">
              <button className="ghost" onClick={() => setPicking('remind')} title={`${t('Back in the inbox then, if nobody answers')}  ${shown('⌘⇧H')}`}>
                <BellRing size={15} /> {describe(new Date(draft.remind))}
              </button>
              <button className="icon small" aria-label={t('No reminder')} title={t('No reminder')} onClick={() => setDraft(({ remind, ...d }) => d)}>
                <X size={12} />
              </button>
            </span>
          ) : (
            <Action icon={<BellRing size={15} />} label={t('Remind')} tip={t('Remind me if nobody answers')} keys="⌘⇧H" onClick={() => setPicking('remind')} />
          )}
          <Action
            icon={<MailCheck size={15} />}
            label={t('Receipt')}
            keys="⌘⇧R"
            aria-pressed={Boolean(draft.receipt)}
            onClick={toggleReceipt}
            tip={draft.receipt ? t('Send it without asking for a read receipt') : t('Ask for a read receipt, which their mail app may send when they open it')}
          />
          <Action icon={<Paperclip size={15} />} label={t('Attach')} tip={t('Attach files')} onClick={() => files.current?.click()} />
          <input ref={files} type="file" multiple hidden onChange={(e) => attach(e.target.files)} />
          {bookingLink && (
            <Action icon={<CalendarClock size={15} />} label={t('Share availability')} tip={t('Share availability: a link to book a time with you')} onMouseDown={(e) => e.preventDefault()} onClick={() => setSharing(true)} />
          )}
          {keyHere && (
            <Action
              icon={<KeyRound size={15} />}
              label={t('Key')}
              aria-pressed={Boolean(attachedKey)}
              onClick={toggleKey}
              tip={attachedKey ? t('Take my public key off') : t('Attach my public key, for people whose apps don’t read it from the mail')}
            />
          )}
          {onSaveTemplate && (
            <Action icon={<LayoutTemplate size={15} />} label={t('Template')} tip={t('Save as template, to start other messages from with ;')} onClick={() => (setAsking(null), setNaming(''))} />
          )}
          {d.usable && (
            <Action
              icon={<Mic size={15} />}
              label={d.phase === 'idle' ? t('Dictate') : t('Stop dictating')}
              keys="⌘D"
              aria-pressed={d.phase !== 'idle'}
              onMouseDown={(e) => e.preventDefault()}
              onClick={d.toggle}
            />
          )}
          {ai && <Action icon={<Sparkles size={15} />} label={t('Write with AI')} keys="⌘J" onMouseDown={(e) => e.preventDefault()} onClick={openWriting} />}
          {canSign && (
            <Action
              icon={signing ? <ShieldCheck size={15} /> : <ShieldOff size={15} />}
              label={signing ? t('Signed') : t('Unsigned')}
              keys="⌘⇧S"
              aria-pressed={signing}
              onClick={toggleSign}
              tip={signing ? t('Send it unsigned') : t('Sign it, so people can tell it is yours')}
            />
          )}
          <Action
            icon={<FileLock size={15} />}
            label={t('Password')}
            keys="⌘⇧L"
            aria-pressed={protecting}
            onClick={toggleProtect}
            tip={protecting ? t('Send it as it is') : t('Protect it with a password, for people encryption can’t reach')}
          />
          {canSign && (
            <Action
              icon={encrypting ? <Lock size={15} /> : <LockOpen size={15} />}
              label={encrypting ? t('Encrypted') : t('Not encrypted')}
              keys="⌘⇧E"
              aria-pressed={encrypting}
              onClick={toggleEncrypt}
              tip={encrypting ? t('Send it unencrypted') : t('Encrypt it, so only its recipients can read it')}
            />
          )}
          <span className="spacer" />
          {(queued || status) && <span className="muted small">{queued ? (uploading.length ? t('Waiting for your {cloud}…', { cloud }) : t('Waiting for the attachments…')) : status}</span>}
          {inDrafts && !queued && !status && (
            <span className="draft-mark" role="img" aria-label={inDrafts === 'saving' ? t('Saving…') : t('Saved')} title={inDrafts === 'saving' ? t('Saving to Drafts…') : t('Saved to Drafts')}>
              {inDrafts === 'saving' ? <span className="spinner" /> : <Check size={13} />}
            </span>
          )}
          <Action icon={<Trash2 size={15} />} label={t('Discard')} tip={t('Discard the draft')} onClick={discard} />
        </div>
      </div>
      {picking && (
        <When
          title={picking === 'later' ? t('Send later') : t('Remind me if nobody answers by')}
          choices={picking === 'later' ? sendChoices() : remindChoices()}
          onPick={picking === 'later' ? sendLater : (at) => setDraft((d) => ({ ...d, remind: at.toISOString() }))}
          onClose={() => (setPicking(null), body.current?.focus())}
        />
      )}
      {sharing && (
        <Availability
          to={recipients(`${draft.to}, ${draft.cc ?? ''}`).map((r) => (r.match(/<([^>]*)>\s*$/)?.[1] ?? r).trim().toLowerCase()).filter(isAddress)}
          accountId={draft.accountId}
          onInsert={(text, link) => shareIn(text, link.id)}
          onClose={() => (setSharing(false), body.current?.focus())}
        />
      )}
      {discarding && (
        <Confirm
          title={t('Discard this draft?')}
          detail={t('It is removed from Drafts too. This can’t be undone.')}
          confirm={t('Discard')}
          cancel={t('Keep')}
          danger
          onConfirm={discarded}
          onClose={() => (setDiscarding(false), body.current?.focus())}
        />
      )}
    </div>
  )
}

/** A button below the message, its icon alone; resting on it shows `tip`, or its name, with its key. */
function Action({ icon, label, tip = label, keys, ...button }: { icon: ReactNode; label: string; tip?: string; keys?: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button className="icon action" aria-label={label} title={keys ? `${tip}  ${shown(keys)}` : tip} {...button}>
      {icon}
    </button>
  )
}

const UNMISTAKABLE = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/** A password to read out or type in: 16 letters and digits that can't be mistaken for each other, in groups of four. */
export function newPassword() {
  const chosen = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => UNMISTAKABLE[b % UNMISTAKABLE.length]).join('')
  return chosen.match(/.{4}/g)!.join('-')
}

/** The address in a recipient as typed, “Anna <anna@example.com>” or the address alone. */
// How many people of a contact group in To and Cc may see each other's addresses before the composer says so.
const EXPOSED = 10

const addressIn = (entry: string) => (entry.match(/<([^>]*)>\s*$/)?.[1] ?? entry).trim().toLowerCase()

/** The draft with any {first_name} still waiting for a recipient, as a template leaves it, filled in. */
const named = (d: Draft) => {
  const first = d.to || d.cc || d.bcc
  return first && d.text.includes('{first_name}') ? { ...d, text: withFirstName(d.text, first) } : d
}

/** Whether what is dragged is files, from Finder or the like, rather than text or something of Dispatch's own. */
export const carriesFiles = (e: DragEvent) => Boolean(e.dataTransfer?.types.includes('Files'))

export function read(file: File): Promise<Attachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () =>
      resolve({ filename: file.name, contentType: file.type || 'application/octet-stream', size: file.size, content: String(reader.result).split(',')[1] })
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}
