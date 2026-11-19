import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { call } from '../api'
import { markForwards } from '../mail/forwards'
import { namesIn, namesInQuote, textOfHtml } from '../voice/spoken'
import { useDarkScheme } from '../mail/appearance'
import { withFirstName } from './drafts'
import { type RichText } from './Editor'
import type { Edit } from './rich'
import { nudgeKey } from './NudgeAsk'
import { t } from '../i18n'
import { composingKey } from '../keys'
import { composerLayout } from './composerLayout'
import { useFind } from './useFind'
import { useWriteWithAi } from './useWriteWithAi'
import { useSnippets } from './snippets'
import { senderChoices } from './senders'
import { useDraftSaving, type Stored } from './useDraftSaving'
import { certified, useMessageSecurity } from './useMessageSecurity'
import { useComposerFiles, type Attaching } from './useComposerFiles'
import { useDictatedText } from './useDictatedText'
import { useGroupExposure } from './useGroupExposure'
import { useClosedLinks } from './useClosedLinks'
import { usePreSendQuestions, type Asking } from './usePreSendQuestions'
import type { Account, Identity } from '../../../server/api/accounts.js'
import type { Draft, Saved, TemplateInfo } from '../../../server/api/compose.js'
import type { Person } from '../../../server/api/mail.js'
import type { Snippet } from '../../../server/api/settings.js'
import type { VoiceState } from '../../../server/api/voice.js'

type Props = {
  draft: Draft
  attaching?: Attaching
  accounts: Account[]
  /** Identities each account can send from, by account ID; until loaded, each account's own address. */
  identities?: Record<string, Identity[]>
  signatures: Record<string, string>
  snippets: Snippet[]
  /** Whether Write with AI (⌘J) is available: on and ready in Settings → AI. */
  ai?: boolean
  /** Whether misspelled words are underlined (Settings → Writing). */
  spellcheck?: boolean
  /** Whether to ask before a reply reaches many people or a list, has a mistyped address or an outsider (Settings → Writing). */
  nudges?: boolean
  /** Dictation (⌘D) settings from Settings → Writing; without it there is no dictation. */
  voice?: VoiceState
  /** Starts listening on open, as for a reply by voice. */
  listen?: boolean
  /** Receives updated dictation settings after a change from the dictation strip, such as a downloaded model. */
  onVoice?: (voice: VoiceState) => void
  /** Opens Settings → Writing, where dictation is set up. */
  onVoiceSettings?: () => void
  /** Offered alongside snippets after `;`. `onSaveTemplate` adds to them via Save as template. */
  templates?: TemplateInfo[]
  onSaveTemplate?: (name: string, draft: Draft) => Promise<void>
  error?: string
  /**
   * The app owns sending: it waits a few seconds so the send can be undone. The composer closes at once without saving
   * later edits; `saved` resolves to the copy in Drafts (once any save in flight finishes) for the app to remove.
   */
  onSend: (draft: Draft, saved: Promise<Saved | undefined>) => void
  /** For replies and forwards of a conversation that can be marked done: send and mark it done (⌥⌘↵). */
  onSendAndDone?: (draft: Draft, saved: Promise<Saved | undefined>) => void
  /** The app owns sending later too. */
  onSendLater: (draft: Draft, at: Date, saved: Promise<Saved | undefined>) => void
  /**
   * Closes at once; `stored` resolves once the final save finishes: `saved` is the copy in Drafts, `kept` means it is
   * kept locally because Drafts couldn't take the latest text. Undefined when the draft was discarded.
   */
  onClose: (stored?: Promise<Stored>) => void
  /** Present when drafts can open in their own window: saves and closes here, to continue there. */
  onPopOut?: (draft: Draft) => void
  /** In its own window the composer fills the window and the window's title is the subject. */
  windowed?: boolean
  /** Changes when the window is asked to close; the composer then closes like Esc, keeping the draft. */
  closeRequest?: number
  /**
   * The user's booking link, available once Dispatch has a server people book through (see AVAILABILITY.md).
   * {booking_link} in the text is replaced by it, and Share availability appears.
   */
  bookingLink?: string | null
  /** Changes to open Share availability (from ⌘K). */
  shareRequest?: number
  /** Changes to trigger ⌘K → Move to Bcc, when `onExposed` has reported people to move. */
  bccRequest?: number
  /** Reports whether a contact group's people in To and Cc would see each other's addresses (enables ⌘K's Move to Bcc). */
  onExposed?: (exposed: boolean) => void
}

/** The action requested while a forward's files were still loading, to run once they are in. */
export type Queued = { then: 'send'; done?: boolean } | { then: 'close' | 'window' } | { then: 'later'; at: Date }

export function Composer(props: Props) {
  const { draft: initial, attaching, accounts, identities = {}, signatures, snippets, ai = false, spellcheck = true, nudges = true, templates = [], error: initialError = '', onSend, onSendAndDone, onSendLater, onClose } = props
  const { onSaveTemplate, onPopOut, windowed = false, closeRequest = 0, voice, listen = false, onVoice = () => {}, onVoiceSettings, bookingLink = null, shareRequest = 0, bccRequest = 0, onExposed } = props
  const [draft, setDraft] = useState(initial)
  const latest = useRef(draft)
  latest.current = draft
  const [queued, setQueued] = useState<Queued | null>(null)
  const [discarding, setDiscarding] = useState(false)
  // Whether Share availability is open; `shared` holds the booking links it inserted, which are closed if the message is discarded.
  const [sharing, setSharing] = useState(false)
  const shared = useRef<string[]>([])
  const [copies, setCopies] = useState(Boolean(initial.cc || initial.bcc))
  const showCopies = () => setCopies(true)
  const [error, setError] = useState(initialError)
  // Which time is being picked: when to send, or when the message returns to the inbox if nobody answers.
  const [picking, setPicking] = useState<'later' | 'remind' | null>(null)
  const [asking, setAsking] = useState<Asking | null>(null)
  const subject = useRef<HTMLInputElement>(null)
  const body = useRef<RichText | null>(null)
  const caret = useRef<[number, number] | null>(null)
  const [showQuote, setShowQuote] = useState(false)
  const dark = useDarkScheme()
  // Whether the caret was placed yet; a new message's body starts above the signature wherever focus comes from.
  const placed = useRef(Boolean(initial.saved))

  // A reply puts the caret at the top of the body, above the quote, before it shows, so early keystrokes go there.
  useLayoutEffect(() => {
    if (!initial.to) return
    placed.current = true
    body.current?.focus()
    body.current?.setSelectionRange(0, 0)
  }, [])

  /** Applies an edit through the editor so ⌘Z undoes it. */
  function apply(edit: Edit) {
    const area = body.current
    if (!area) return
    area.focus()
    area.apply(edit)
  }

  const { senders, senderKey, setSender } = senderChoices({ accounts, identities, signatures, setDraft })
  const saving = useDraftSaving({ initial, draft, latest, forwarding: Boolean(attaching), signatures, certified: (d) => certified(accounts, d), windowed, onClose })
  const { status, setStatus } = saving
  const security = useMessageSecurity({ accounts, draft, setDraft, setStatus })
  const { own, canSign, toggleSign, toggleEncrypt, toggleProtect } = security
  const writer = useWriteWithAi({ ai, draft, setDraft, signatures, body, caret, names: peopleNamed })
  const { writing, openWriting } = writer
  const files = useComposerFiles({
    attaching, draft, setDraft, latest, own, arrived: saving.arrived, unqueue: () => setQueued(null), setError, unask: () => setAsking(null), ownEnd: writer.ownEnd, apply,
  })
  const { arriving, waiting } = files
  const exposure = useGroupExposure({ draft, setDraft, showCopies, bccRequest, onExposed })
  const links = useClosedLinks(draft)
  const questions = usePreSendQuestions({
    draft, setDraft, asking, setAsking, own, fromAddress: security.fromAddress, ownAddresses: senders.map((s) => s.email.toLowerCase()), nudges,
    arriving, uploading: files.uploading, tooLarge: files.tooLarge, notShared: links.notShared, encrypting: security.encrypting,
    unencryptable: security.unencryptable, body, subject, files: files.files,
  })
  const { addressed, concern, fixNudge, backTo } = questions

  const quoteText = useMemo(() => textOfHtml(draft.quote ?? '').slice(0, 20_000), [draft.quote])
  /** Names of everyone in the message, the quoted conversation and the user; dictation and Tidy up spell them correctly. */
  function peopleNamed() {
    const d = latest.current
    const me = senders.find((s) => s.account.id === d.accountId && (!d.from || s.email === d.from))
    return [...new Set([...namesIn(d.to, d.cc ?? '', d.bcc ?? ''), ...namesInQuote(`${quoteText}\n${d.text}`), me?.name ?? '', me?.account.name ?? ''].filter(Boolean))]
  }
  const { d, afterword, tidy, undoDictation } = useDictatedText({
    voice, ai, listen, draft, latest, setDraft, body, subject, placed, quoteText, names: peopleNamed, apply, tidyUp: writer.tidyUp,
  })
  const offers = useSnippets({ snippets, templates, draft, setDraft, caret, setError, latest, showCopies, onSaveTemplate, body, signatures, setStatus })
  const finder = useFind({ draft, body, running: writer.running })
  const { findBar, go, openFind, closeFind } = finder

  useEffect(() => {
    if (waiting || !queued) return
    setQueued(null)
    if (queued.then === 'send') send(queued.done)
    else if (queued.then === 'later') sendLater(queued.at)
    else if (queued.then === 'window') popOut()
    else close()
  }, [files.arriving, files.uploading, queued])

  useEffect(() => {
    if (closeRequest) close()
  }, [closeRequest])

  useEffect(() => {
    if (shareRequest && bookingLink) setSharing(true)
  }, [shareRequest])

  // Replaces {booking_link} (from a signature, snippet or template) with the user's booking link.
  useEffect(() => {
    if (bookingLink && draft.text.includes('{booking_link}')) setDraft((d) => ({ ...d, text: d.text.replaceAll('{booking_link}', () => bookingLink) }))
  }, [draft.text, bookingLink])

  useEffect(() => {
    if (windowed) document.title = draft.subject || t('New message')
  }, [windowed, draft.subject])

  // Moves the caret to the position requested through `caret` after the text changed (snippet, formatting).
  useLayoutEffect(() => {
    if (caret.current === null) return
    body.current?.setSelectionRange(...caret.current)
    caret.current = null
  }, [draft.text])

  const set = (field: keyof Draft) => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setDraft((d) => ({ ...d, [field]: e.target.value }))
  const setAddress = (field: 'to' | 'cc' | 'bcc') => (value: string) => (setDraft((d) => ({ ...d, [field]: value })), questions.setAddressError(''))
  // The forwarded mail rendered as a card (see forwards.tsx); the user's own addresses show as "Me".
  const forwarded = useMemo(() => {
    const mine = (p: Person) => senders.some((s) => s.email.toLowerCase() === p.address?.toLowerCase())
    return draft.forward && draft.quote ? (markForwards(draft.quote, draft.subject, mine) ?? draft.quote) : null
  }, [draft.forward, draft.quote])

  // Requests a read receipt to the from address; the recipient's mail app may or may not send it.
  const toggleReceipt = () => setDraft(({ receipt, ...d }) => (receipt ? d : { ...d, receipt: true }))

  /** Runs the same checks as sending, then opens the time picker. */
  function later() {
    if (!addressed()) return
    const about = concern()
    if (about) return setAsking({ ...about, then: 'later' })
    setPicking('later')
  }

  /** Dismisses the current question and continues sending; the next question, if any, is asked. */
  function anyway() {
    if (!asking) return
    questions.waive(asking.about)
    if (asking.then === 'send') send(asking.done)
    else later()
  }

  /** Sends; with `done`, also marks the conversation being answered as done. */
  function send(done = false) {
    if (!addressed()) return
    const about = concern()
    if (about) return setAsking({ ...about, then: 'send', done })
    if (waiting) return setQueued({ then: 'send', done })
    if (done && onSendAndDone) onSendAndDone(...going())
    else onSend(...going())
  }

  function sendLater(at: Date) {
    if (waiting) return setQueued({ then: 'later', at })
    const [d, saved] = going()
    onSendLater(d, at, saved)
  }

  const going = () => saving.going(draft, named({ ...draft, ...security.sealing }))

  /** Saves the draft and continues it in its own window. */
  async function popOut() {
    if (!onPopOut) return
    if (arriving.length) return setQueued({ then: 'window' })
    onPopOut(await saving.handOver(draft))
  }

  /** Key handler for the text, run before the editor's own formatting keys (Editor.tsx). */
  function onBodyKey(e: globalThis.KeyboardEvent, area: RichText) {
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && (undoDictation() || writer.undoWriting())) {
      e.preventDefault()
      e.stopPropagation()
      return
    }
    offers.onOfferKey(e, area)
  }

  async function close() {
    if (arriving.length) return setQueued({ then: 'close' })
    await saving.close()
  }

  /** Inserts Share availability's text at the caret on its own line. */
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
    if (saving.isEmpty(draft)) return discarded()
    setDiscarding(true)
  }

  const discarded = () => saving.discard(() => shared.current.map((id) => call('DELETE /api/booking/links/:id', { id })))

  function onKeyDown(e: KeyboardEvent) {
    if (composingKey(e)) return
    // ⌘D dictates; while listening, Esc stops dictation instead of closing the message.
    if (!writing && d.key(e)) return e.preventDefault(), e.stopPropagation()
    if (d.phase !== 'idle' && e.key === 'Escape') return e.preventDefault(), e.stopPropagation(), d.stop()
    // ⌘J right after dictating tidies up the dictated text.
    if (ai && afterword && e.key.toLowerCase() === 'j' && (e.metaKey || e.ctrlKey) && !e.shiftKey) return e.preventDefault(), e.stopPropagation(), tidy()
    // While a question is shown: ↵ presses the focused button, ⌘↵ sends anyway, Esc returns to writing.
    if (asking && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) anyway()
    else if (asking && e.key === 'Escape') backTo('body')
    else if (asking?.nudge && fixNudge && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toUpperCase() === nudgeKey(asking.nudge) && (e.target as HTMLElement).closest('.ask')) fixNudge()
    else if (offers.naming !== null && e.key === 'Escape') (offers.setNaming(null), body.current?.focus())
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

  return composerLayout({
    ...files, ...security, ...writer, find: finder, ...offers, ...exposure, ...links, ...questions,
    windowed, onKeyDown, draft, onPopOut, popOut, close, senders, senderKey, setSender, setAddress, initial, copies, setCopies,
    subject, set, spellcheck, voice, body, setDraft, d, onBodyKey, placed, snippets, templates, ai, setShowQuote, showQuote,
    forwarded, dark, error, asking, setAsking, anyway, afterword, tidy, onVoice, onVoiceSettings, send, onSendAndDone, later,
    setPicking, toggleReceipt, bookingLink, setSharing, onSaveTemplate, queued, status, discard, picking, sendLater, sharing,
    shareIn, discarding, discarded, setDiscarding,
  })
}

/** The draft with any pending {first_name} (as a template leaves it) filled in from the first recipient. */
const named = (d: Draft) => {
  const first = d.to || d.cc || d.bcc
  return first && d.text.includes('{first_name}') ? { ...d, text: withFirstName(d.text, first) } : d
}
