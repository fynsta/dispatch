import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type KeyboardEvent } from 'react'
import { loadContacts, loadGroups } from './AddressInput'
import { call, type Account, type Attachment, type ClosedLink, type Contact, type ContactGroup, type Draft, type Identity, type Person, type Saved, type Snippet, type TemplateInfo, type VoiceState } from '../api'
import { markForwards } from '../mail/forwards'
import { useDictation } from '../voice/Dictation'
import { commandEdit, fitted, languageOf, namesIn, namesInQuote, textOfHtml, type Command } from '../voice/spoken'
import { useDarkScheme } from '../mail/appearance'
import { addressIn, takesNoReplies } from '../../../server/mail/addresses.ts'
import { isRecipient, recipients, signatureBlock, signatureOf, swapSignature, withFirstName } from './drafts'
import { type RichText } from './Editor'
import { mentionsAttachment, ownText } from './forgotten'
import { filesLimit, filesSize, largestOf, size } from './largest'
import { fixed, nudgeFor, without, type Nudge } from './nudges'
import { nudgeKey } from './NudgeAsk'
import { locale, t, tn } from '../i18n'
import { composingKey } from '../keys'
import { composerLayout } from './composerLayout'
import { useFind } from './useFind'
import { useWriteWithAi, type Writing } from './useWriteWithAi'
import { composerSnippets } from './snippets'

/** A forward's files while they load: their names are known at once; sending, sending later and closing wait for the promise. */
export type Attaching = { names: string[]; files: Promise<Attachment[] | Error> }
/** Where a closed draft ended up: saved in Drafts, or kept locally until Drafts can take it. */
export type Stored = { saved?: Saved; kept?: boolean }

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

/** What to confirm before sending, and whether the send is now or at a time still to be picked; `done` also marks the conversation done. */
export type Asking = { about: 'refused' | 'noreply' | 'attachment' | 'size' | 'documents' | 'subject' | Nudge['about']; nudge?: Nudge; then: 'send' | 'later'; done?: boolean }

/** A `;` plus the start of a snippet's or template's name typed in the body, from `start` to the caret at `end`. */
export type Typing = { start: number; end: number; name: string }
export type Offer = { snippet: Snippet } | { template: TemplateInfo }

const contentOf = (d: Draft) => JSON.stringify({ ...d, saved: undefined, newer: undefined })

export function Composer(props: Props) {
  const { draft: initial, attaching, accounts, identities = {}, signatures, snippets, ai = false, spellcheck = true, nudges = true, templates = [], error: initialError = '', onSend, onSendAndDone, onSendLater, onClose } = props
  const { onSaveTemplate, onPopOut, windowed = false, closeRequest = 0, voice, listen = false, onVoice = () => {}, onVoiceSettings, bookingLink = null, shareRequest = 0, bccRequest = 0, onExposed } = props
  const [draft, setDraft] = useState(initial)
  // The right-click menu of an attached file; `at` is its index in the draft's attachments.
  const [fileMenu, setFileMenu] = useState<{ x: number; y: number; at: number } | null>(null)
  const [arriving, setArriving] = useState(attaching?.names ?? [])
  const [queued, setQueued] = useState<Queued | null>(null)
  // Files being uploaded to the account's Drive or OneDrive to be sent as links; sending waits for them like for arriving files.
  const [uploading, setUploading] = useState<Attachment[]>([])
  const [discarding, setDiscarding] = useState(false)
  // Whether Share availability is open; `shared` holds the booking links it inserted, which are closed if the message is discarded.
  const [sharing, setSharing] = useState(false)
  const shared = useRef<string[]>([])
  const [copies, setCopies] = useState(Boolean(initial.cc || initial.bcc))
  const [error, setError] = useState(initialError)
  // The recipient problem found when sending; cleared when the recipients change.
  const [addressError, setAddressError] = useState('')
  const [status, setStatus] = useState('')
  // Which time is being picked: when to send, or when the message returns to the inbox if nobody answers.
  const [picking, setPicking] = useState<'later' | 'remind' | null>(null)
  const [typing, setTyping] = useState<Typing | null>(null)
  const [choice, setChoice] = useState(0)
  // The template name being typed in Save as template; null when that prompt is closed.
  const [naming, setNaming] = useState<string | null>(null)
  const [asking, setAsking] = useState<Asking | null>(null)
  // Questions the user already answered with "send anyway".
  const waived = useRef(new Set<Asking['about']>())
  const subject = useRef<HTMLInputElement>(null)
  const body = useRef<RichText | null>(null)
  const files = useRef<HTMLInputElement>(null)
  const caret = useRef<[number, number] | null>(null)
  const [showQuote, setShowQuote] = useState(false)
  const dark = useDarkScheme()
  // Whether the caret was placed yet; a new message's body starts above the signature wherever focus comes from.
  const placed = useRef(Boolean(initial.saved))
  // The draft is saved to the account's Drafts folder two seconds after each change, one save at a time.
  const saved = useRef(initial.saved)
  // The content last saved to Drafts, to detect changes. The opening content counts as saved only if it is already in
  // Drafts: a draft with `saved` (and not `newer`), or a forward with attachments. A message sent before its first
  // save and then taken back, one kept locally or taken off the schedule, a link's or a template's is saved even if
  // unchanged, as is one with text newer than its Drafts copy. An untouched forward isn't saved until edited.
  const lastSaved = useRef((initial.saved && !initial.newer) || attaching ? contentOf(initial) : '')
  const saving = useRef(Promise.resolve())
  // Whether a save to Drafts is in flight, whose copy Drafts may soon have.
  const savingNow = useRef(false)
  const done = useRef(false)
  const latest = useRef(draft)
  latest.current = draft
  // ID of the local copy, written a moment after each change so typed text survives a quit or an unreachable Drafts folder.
  const kept = initial.kept ?? ''

  // A reply puts the caret at the top of the body, above the quote, before it shows, so early keystrokes go there.
  useLayoutEffect(() => {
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
      // Drop the queued action: nothing is sent without its files unless the user asks again.
      if (files instanceof Error) {
        setQueued(null)
        return setError(t('The attachments could not be added: {error}', { error: files.message }))
      }
      // An untouched forward is still unchanged once its files are in, so there is nothing new to save.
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

  // Warns once per draft when more than ten members of a contact group are in To and Cc (they'd see each other's
  // addresses), until they are moved to Bcc or left. Group addresses never count; their members' addresses stay on the server.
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

  /** Moves the exposed contact group members from To and Cc to Bcc. */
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

  // No-reply recipients (such as a shop's noreply@), confirmed before sending.
  const noReply = useMemo(
    () => [...new Set([draft.to, draft.cc ?? '', draft.bcc ?? ''].flatMap(recipients).filter(isRecipient).map(addressIn).filter(takesNoReplies))],
    [draft.to, draft.cc, draft.bcc],
  )
  /** Removes the no-reply addresses and returns to writing. */
  function removeNoReply() {
    setAsking(null)
    setDraft((d) => ({ ...d, to: without(d.to, noReply), cc: without(d.cc, noReply), bcc: without(d.bcc, noReply) }))
    body.current?.focus()
  }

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

  const { writing, setWriting, running, writeError, setWriteError, unwrite, ownEnd, openWriting, write, closeWriting } = useWriteWithAi({ ai, draft, setDraft, signatures, body, caret, names: peopleNamed })

  // Dictation (⌘D): heard text is inserted at the caret in the body or subject, one phrase at a time, so ⌘Z undoes a
  // phrase while listening; after stopping, ⌘Z undoes all of it, like AI-written text.
  const into = useRef<'body' | 'subject'>('body')
  // Each phrase's inserted text and position; "delete that" removes the latest while it is still there.
  const said = useRef<{ from: number; text: string }[]>([])
  const dictated = useRef<{ before: string; start: number; end: number; words: number } | null>(null)
  const undictate = useRef<{ before: string; after: string } | null>(null)
  const [afterword, setAfterword] = useState<{ words: number; start: number; end: number } | null>(null)
  const quoteText = useMemo(() => textOfHtml(draft.quote ?? '').slice(0, 20_000), [draft.quote])  /** Names of everyone in the message, the quoted conversation and the user; dictation and Tidy up spell them correctly. */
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

  // The post-dictation summary stays for 12 seconds, then disappears.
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

  /** ⌘J right after dictating: sends the dictated text to Write with AI to clean up (fillers like "ähm") in the user's style. */
  function tidy(done: { start: number; end: number } | null = undictate.current?.after === latest.current.text ? afterword : null) {
    if (!ai || !done || done.end <= done.start) return
    setAfterword(null)
    const given: Writing = { mode: 'selection', start: done.start, end: done.end, tidy: true }
    setWriteError(null)
    setWriting(given)
    write('', given, true)
  }

  // A reply by voice starts listening on open, once the caret is placed.
  useEffect(() => {
    if (listen) d.start()
  }, [])

  /**
   * Whether nothing has been written: no recipients, subject or files, and no text beyond the signature and the quoted
   * or forwarded mail, whichever sender is chosen. A reply's or forward's prefilled recipients, subject and quote don't
   * count as written; words below the signature do, and in a new message so does a quote.
   */
  const isEmpty = (d: Draft) => {
    const answering = Boolean(initial.inReplyTo || initial.forwarding || initial.forward)
    const given = (field: 'to' | 'cc' | 'bcc' | 'subject') => !d[field] || (answering && d[field] === initial[field])
    const signature = signatureBlock(signatureOf(signatures, d.accountId, d.from))
    const text = signature ? d.text.replace(signature, '') : d.text
    return given('to') && given('cc') && given('bcc') && given('subject') && !d.attachments.length && (d.text.trim() === signature.trim() || !(answering ? ownText(text) : text).trim())
  }

  // Editing the message dismisses any pending question.
  useEffect(() => setAsking(null), [draft.text, draft.subject, draft.attachments])
  // A "send anyway" for oversized files is forgotten when the attachments change.
  useEffect(() => void waived.current.delete('size'), [draft.attachments])

  // The account server's size limit, fetched once there are files; undefined until it answers.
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

  // If the draft is emptied again, the local copy is deleted so a quit leaves nothing to save to Drafts.
  const keptHere = useRef(Boolean(kept) && !isEmpty(initial))
  useEffect(() => {
    if (!kept) return
    const timer = setTimeout(() => done.current || (isEmpty(draft) ? keptHere.current && unkeep() : keep(draft)), 400)
    return () => clearTimeout(timer)
  }, [draft])

  /** Marks `d` as newer than its Drafts copy when Drafts holds older text or a save is in flight; whoever reopens it is told. */
  const newerThanSaved = (d: Draft) => ((saved.current || savingNow.current) && contentOf(d) !== lastSaved.current) || undefined

  // As in Drafts, the password isn't kept.
  const keep = (d: Draft, open = true) => {
    keptHere.current = true
    return call('POST /api/kept', { id: kept, draft: { ...d, protect: undefined, saved: saved.current, newer: newerThanSaved(d) }, open }).catch(() => {})
  }
  const unkeep = () => {
    keptHere.current = false
    return kept && call('DELETE /api/kept/:id', { id: kept }).catch(() => {})
  }

  /**
   * Deletes the Drafts copy of a draft that has been emptied again, instead of saving it empty, whichever account it is
   * from now; later text goes into a new copy. If Drafts can't delete it now, it is retried on the next save.
   */
  async function unsave() {
    if (!saved.current) return
    try {
      // Sends the kept ID so the server forgets the copies it saved.
      await call('POST /api/drafts/discard', { ...saved.current, ...(kept && { kept }) })
      saved.current = undefined
      lastSaved.current = ''
      setStatus('')
    } catch {}
  }

  /** Queues a save to Drafts after any save in flight; `last` marks the final save on close, after which no more run. */
  function save(d: Draft, last = false) {
    saving.current = saving.current.then(async () => {
      if (done.current && !last) return
      if (isEmpty(d)) return unsave()
      const content = contentOf(d)
      if (content === lastSaved.current) return
      savingNow.current = true
      try {
        // Encrypted only when the account has a certificate for the from address, as when sending.
        // The password is never saved.
        saved.current = await call('POST /api/drafts', { ...d, ...(!certified(d) && { encrypt: undefined }), protect: undefined, saved: saved.current })
        lastSaved.current = content
        setStatus('')
      } catch (e) {
        // A locally kept draft is moved to Drafts later, so no error is shown.
        if (!kept) setStatus(t('Not saved: {error}', { error: (e as Error).message }))
      } finally {
        savingNow.current = false
      }
    })
    return saving.current
  }

  const set = (field: keyof Draft) => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setDraft((d) => ({ ...d, [field]: e.target.value }))
  const setAddress = (field: 'to' | 'cc' | 'bcc') => (value: string) => (setDraft((d) => ({ ...d, [field]: value })), setAddressError(''))
  // The From select lists every account's identities; picking one sets both the account and the from address.
  const senders = accounts.flatMap((a) => (identities[a.id]?.length ? identities[a.id] : [{ name: a.name, email: a.email }]).map((i) => ({ account: a, ...i })))
  const senderKey = (accountId: string, email?: string) => (email && email !== accounts.find((a) => a.id === accountId)?.email ? `${accountId} ${email}` : accountId)
  // The forwarded mail rendered as a card (see forwards.tsx); the user's own addresses show as "Me".
  const forwarded = useMemo(() => {
    const mine = (p: Person) => senders.some((s) => s.email.toLowerCase() === p.address?.toLowerCase())
    return draft.forward && draft.quote ? (markForwards(draft.quote, draft.subject, mine) ?? draft.quote) : null
  }, [draft.forward, draft.quote])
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

  // Mail from an address covered by the account's certificate or PGP key is signed unless the account settings or the
  // user opt out (the certificate's setting wins when both exist), and encrypted when the user asks.
  const own = accounts.find((a) => a.id === draft.accountId)
  const canSign = certified(draft)
  const signing = canSign && (draft.sign ?? (own?.smime ?? own?.pgp)!.sign)
  const toggleSign = () => canSign && setDraft((d) => ({ ...d, sign: !signing }))
  const encrypting = canSign && Boolean(draft.encrypt)
  const toggleEncrypt = () => canSign && setDraft(({ protect, ...d }) => ({ ...d, encrypt: !encrypting }))

  const fromAddress = (draft.from ?? own?.email ?? '').toLowerCase()

  // Files too large to send are uploaded to the account's Drive or OneDrive and replaced in the text by a link, if the
  // account allows it (the `uploads` permission). `inside`: the link opens only for the organisation's people.
  const canShare = own?.kind === 'google' || own?.kind === 'microsoft'
  const cloud = own?.kind === 'microsoft' ? 'OneDrive' : 'Drive'
  const [unshared, setUnshared] = useState<{ error: string; access: boolean; files: Attachment[] } | null>(null)
  const [inside, setInside] = useState(false)

  /** The largest files, taken in order until the remaining total fits the server's limit. */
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

  /** Uploads `files` to the account's Drive or OneDrive one at a time, inserting each link above the signature as it completes. */
  async function shareAsLinks(files = overLimit()) {
    setAsking(null)
    setUnshared(null)
    setUploading((u) => [...u, ...files])
    for (const [i, file] of files.entries()) {
      try {
        const { link, scope } = await call('POST /api/cloud/upload', { account: draft.accountId, filename: file.filename, contentType: file.contentType, content: file.content })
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
  // The account's PGP public key can be attached as a .asc file for recipients whose apps don't read the Autocrypt header.
  const keyHere = Boolean(own?.pgp?.addresses.includes(fromAddress))
  const attachedKey = draft.attachments.find((a) => a.contentType === 'application/pgp-keys')
  async function toggleKey() {
    if (attachedKey) return setDraft((d) => ({ ...d, attachments: d.attachments.filter((a) => a !== attachedKey) }))
    const { key } = await call('GET /api/accounts/:id/pgp/public', { id: draft.accountId }).catch(() => ({ key: null }))
    if (key) setDraft((d) => ({ ...d, attachments: [...d.attachments, { filename: `${fromAddress}.asc`, contentType: 'application/pgp-keys', size: key.length, content: btoa(key) }] }))
  }

  // For recipients encryption can't reach, the message can be password-protected instead, with a generated password.
  const protecting = Boolean(draft.protect) && !encrypting
  const toggleProtect = () => setDraft(({ protect, ...d }) => (protecting ? d : { ...d, encrypt: false, protect: { password: newPassword() } }))
  // Requests a read receipt to the from address; the recipient's mail app may or may not send it.
  const toggleReceipt = () => setDraft(({ receipt, ...d }) => (receipt ? d : { ...d, receipt: true }))
  const [copied, setCopied] = useState(false)
  const copyPassword = () => draft.protect && navigator.clipboard.writeText(draft.protect.password).then(() => setCopied(true))

  // While encrypting, asks the server (once the recipients stop changing) why some recipients can't be encrypted for;
  // with a PGP key, the composer can look up their keys.
  const [unencryptable, setUnencryptable] = useState<{ problem: string; missing: string[] } | null>(null)
  const [looked, setLooked] = useState<'looking' | number>(0)
  const lockedTo = encrypting ? [draft.to, draft.cc, draft.bcc].flatMap(recipients).filter(isRecipient).map(addressIn).join(',') : ''
  useEffect(() => {
    setUnencryptable(null)
    if (!lockedTo || looked === 'looking') return
    let stale = false
    const timer = setTimeout(() => {
      call('GET /api/encryption', { account: draft.accountId, addresses: lockedTo })
        .then(({ problem, missing }) => !stale && setUnencryptable(problem ? { problem, missing } : null))
        .catch(() => {})
    }, 300)
    return () => ((stale = true), clearTimeout(timer))
  }, [lockedTo, draft.accountId, looked])

  // Shared documents linked in the user's text that some recipients can't open; the server is asked once the links and
  // recipients stop changing (the `files` permission).
  const [closed, setClosed] = useState<ClosedLink[]>([])
  const linked = useMemo(() => [...new Set([...ownText(draft.text).matchAll(/https:\/\/[^\s()<>[\]]+/g)].map((m) => m[0]))].join(' '), [draft.text])
  const everyone = [draft.to, draft.cc, draft.bcc].flatMap(recipients).filter(isRecipient).map(addressIn).join(',')
  useEffect(() => {
    if (!linked || !everyone) return setClosed([])
    let stale = false
    const timer = setTimeout(() => {
      call('POST /api/links/access', { account: draft.accountId, links: linked.split(' '), recipients: everyone.split(',') })
        .then((r) => !stale && setClosed(r.closed))
        .catch(() => {})
    }, 800)
    return () => ((stale = true), clearTimeout(timer))
  }, [linked, everyone, draft.accountId])
  const closedText = (c: (typeof closed)[number]) => {
    const people = new Intl.ListFormat(locale(), { type: 'conjunction' }).format(c.people)
    return c.name ? t('“{name}” isn’t shared with {people}.', { people, name: c.name }) : t('The document linked to isn’t shared with {people}.', { people })
  }

  async function lookForKeys() {
    if (!unencryptable) return
    setLooked('looking')
    const { found } = await call('POST /api/keys/lookup', { addresses: unencryptable.missing }).catch(() => ({ found: [] as string[] }))
    setStatus(found.length ? t('Found the key of {addresses}', { addresses: new Intl.ListFormat(locale(), { type: 'conjunction' }).format(found) }) : t('Found no key for them'))
    setLooked(Date.now())
  }

  /** Whether the account has a certificate or PGP key for the draft's from address, which lets it sign and encrypt. */
  function certified(d: Draft) {
    const account = accounts.find((a) => a.id === d.accountId)
    const from = (d.from ?? account?.email ?? '').toLowerCase()
    return Boolean(account?.smime?.addresses.includes(from) || account?.pgp?.addresses.includes(from))
  }

  function addressed() {
    const entries = [draft.to, draft.cc, draft.bcc].flatMap(recipients)
    const wrong = entries.filter((e) => !isRecipient(e))
    if (!entries.length) setAddressError(t('Add at least one recipient.'))
    else if (wrong.length) {
      const addresses = new Intl.ListFormat(locale(), { type: 'conjunction' }).format(wrong.map((w) => t('“{address}”', { address: w })))
      setAddressError(tn(wrong.length, '{addresses} isn’t an email address.', '{addresses} aren’t email addresses.', { addresses }))
    } else if (encrypting && unencryptable) setAddressError(t('It can’t be encrypted. {problem}', { problem: unencryptable.problem }))
    else return true
    return false
  }

  // Exchange refused the last send from this shared mailbox and the draft is from its own address; it may refuse again.
  const fromAccount = accounts.find((a) => a.id === draft.accountId)
  const refused = fromAccount?.sendRefused && (!draft.from || draft.from.toLowerCase() === fromAccount.email) ? fromAccount : undefined

  /**
   * The first thing to confirm before sending, if any. Checked in order: a refused shared mailbox, no-reply recipients,
   * nudges, oversized files, a mentioned but missing attachment, inaccessible linked documents, a missing subject.
   */
  function concern(): Pick<Asking, 'about' | 'nudge'> | undefined {
    if (!waived.current.has('refused') && refused) return { about: 'refused' }
    if (!waived.current.has('noreply') && noReply.length) return { about: 'noreply' }
    const nudge = nudges ? nudgeFor(draft, { own: [fromAddress, ...senders.map((s) => s.email.toLowerCase())], contacts, waived: waived.current }) : undefined
    if (nudge) return { about: nudge.about, nudge }
    const attached = draft.attachments.some((a) => !a.cid) || arriving.length > 0
    if (!waived.current.has('size') && tooLarge && !uploading.length) return { about: 'size' }
    if (!waived.current.has('attachment') && !attached && mentionsAttachment(draft.text)) return { about: 'attachment' }
    if (!waived.current.has('documents') && closed.length) return { about: 'documents' }
    if (!waived.current.has('subject') && !draft.subject.trim()) return { about: 'subject' }
  }

  // Contacts used to detect mistyped addresses, loaded once.
  const [contacts, setContacts] = useState<Contact[]>([])
  useEffect(() => void (nudges && loadContacts().then(setContacts)), [nudges])

  // Applies the current nudge's fix and returns to writing; undefined when the nudge has no fix.
  const nudgeFixed = asking?.nudge && fixed(draft, asking.nudge)
  const fixNudge = nudgeFixed
    ? () => {
        setAsking(null)
        setDraft((d) => ({ ...d, ...nudgeFixed }))
        body.current?.focus()
      }
    : undefined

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
    waived.current.add(asking.about)
    setAsking(null)
    if (asking.then === 'send') send(asking.done)
    else later()
  }

  /** Removes the largest attachment. */
  function removeLargest() {
    setAsking(null)
    const files = draft.attachments.filter((a) => !a.cid)
    const largestFile = files.reduce((a, b) => (b.size > a.size ? b : a), files[0])
    setDraft((d) => ({ ...d, attachments: d.attachments.filter((a) => a !== largestFile) }))
    body.current?.focus()
  }

  /** Dismisses the question and focuses the field where the problem can be fixed (or opens the file picker). */
  function backTo(where: 'body' | 'subject' | 'files') {
    setAsking(null)
    // Focus the body so keys keep working in the composer after the file picker closes.
    const field = where === 'subject' ? subject : body
    field.current?.focus()
    if (where === 'files') files.current?.click()
  }

  /** Sends; with `done`, also marks the conversation being answered as done. */
  function send(done = false) {
    if (!addressed()) return
    const about = concern()
    if (about) return setAsking({ ...about, then: 'send', done })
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
   * The draft to send now, plus a promise of its Drafts copy (after any save in flight) for the app to delete. Stops further
   * saves to Drafts, since sending empties it; the local copy is kept until the message has gone.
   */
  function going(): [Draft, Promise<Saved | undefined>] {
    done.current = true
    if (kept) keep(draft)
    const d = named({ ...draft, ...(canSign && { sign: signing }), encrypt: encrypting || undefined, protect: protecting ? draft.protect : undefined, saved: saved.current, newer: newerThanSaved(draft) })
    return [d, saving.current.then(() => saved.current)]
  }

  /** Saves the draft and continues it in its own window. */
  async function popOut() {
    if (!onPopOut) return
    if (arriving.length) return setQueued({ then: 'window' })
    await save(draft)
    done.current = true
    // Includes text typed while saving; the window saves that to Drafts in turn.
    const d = latest.current
    if (kept) await keep(d)
    onPopOut({ ...d, saved: saved.current, newer: newerThanSaved(d) })
  }

  const { offered, offersFor, typedIn, notice, insert, saveTemplate, apply } = composerSnippets({
    typing, snippets, templates, setTyping, setChoice, draft, setDraft, d, caret, setError, latest, setCopies,
    onSaveTemplate, setNaming, body, saved, signatures, setStatus,
  })

  const { findBar, finding, replaced, findField, replaceField, matches, match, found, openFind, look, go, replace, replaceEvery, closeFind, onFindKey } = useFind({
    draft, body, running,
  })

  /** Key handler for the text, run before the editor's own formatting keys (Editor.tsx). */
  function onBodyKey(e: globalThis.KeyboardEvent, area: RichText) {
    // ⌘Z after dictation has stopped undoes everything it wrote, while the text is still as dictation left it.
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && d.phase === 'idle' && undictate.current?.after === draft.text) {
      e.preventDefault()
      e.stopPropagation()
      const { before } = undictate.current
      undictate.current = null
      setAfterword(null)
      return setDraft((d) => ({ ...d, text: before }))
    }
    // ⌘Z right after AI wrote restores the previous text.
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && unwrite.current?.after === draft.text) {
      e.preventDefault()
      e.stopPropagation()
      const { before } = unwrite.current
      unwrite.current = null
      return setDraft((d) => ({ ...d, text: before }))
    }
    // Re-read the typed `;name` now: fast typing can outrun the rendered offers.
    const now = typedIn(area)
    const offers = offersFor(now)
    if (!offers.length || e.metaKey || e.ctrlKey) return
    if (e.key === 'ArrowDown') setChoice((i) => (i + 1) % offers.length)
    else if (e.key === 'ArrowUp') setChoice((i) => (i - 1 + offers.length) % offers.length)
    else if (e.key === 'Enter' || e.key === 'Tab') insert(offers[now?.name === typing?.name ? choice : 0] ?? offers[0], now)
    else if (e.key === 'Escape') setTyping(null)
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  /** Closes and keeps the draft in Drafts; if Drafts can't take it now (offline), it is kept locally and moved there later. */
  async function close() {
    if (arriving.length) return setQueued({ then: 'close' })
    const d = latest.current
    done.current = true
    // A separate window closes as soon as it has handed the draft to the local store, which saves it to Drafts.
    // An emptied draft is discarded: the server removes its Drafts copy, including one from a save in flight.
    if (windowed && kept) {
      if (isEmpty(d)) await Promise.all([unkeep(), call('POST /api/drafts/discard', { ...saved.current, kept }).catch(() => {})])
      else await (contentOf(d) === lastSaved.current ? unkeep() : keep(d, false))
      return onClose()
    }
    const stored = save(d, true).then(async (): Promise<Stored> => {
      // An empty draft is not kept locally.
      const inDrafts = contentOf(d) === lastSaved.current || isEmpty(d)
      if (inDrafts) unkeep()
      else if (kept) await keep(d, false)
      return inDrafts || !kept ? { saved: saved.current } : { saved: saved.current, kept: true }
    })
    onClose(stored)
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
    if (isEmpty(draft)) return discarded()
    setDiscarding(true)
  }

  /** Closes at once; the server deletes the Drafts copy, including the newest one from a save in flight. */
  async function discarded() {
    done.current = true
    const copy = kept ? call('POST /api/drafts/discard', { ...saved.current, kept }) : saving.current.then(() => saved.current && call('POST /api/drafts/discard', saved.current))
    const links = shared.current.map((id) => call('DELETE /api/booking/links/:id', { id }))
    // A separate window waits for the server before closing.
    const asked = Promise.all([copy, ...links, unkeep()]).catch(() => {})
    if (windowed) await asked
    onClose()
  }

  async function attach(list: FileList | File[] | null) {
    const added = await Promise.all([...(list ?? [])].map(read))
    setDraft((d) => ({ ...d, attachments: [...d.attachments, ...added] }))
  }

  /** The title of a shared document for a URL pasted alone, as visible to the sending account; null for other URLs. */
  const documentName = (url: string) =>
    call('GET /api/links/name', { account: draft.accountId, url })
      .then(({ name }) => name)
      .catch(() => null)

  // Data URLs of images just inserted into the text, so they display before the draft state has the attachments.
  const pictures = useRef(new Map<string, string>())
  const imageSrc = (src: string) => {
    if (pictures.current.has(src)) return pictures.current.get(src)
    const file = latest.current.attachments.find((a) => a.cid && `cid:${a.cid}` === src)
    return file?.content ? `data:${file.contentType};base64,${file.content}` : undefined
  }

  /** Inserts pasted or dropped images inline at the caret; other files are attached. */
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

  // Files dragged anywhere over the composer highlight it and are attached when dropped; images dropped on the text go inline instead.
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

  return composerLayout({
    noReply, removeNoReply,
    windowed, dropping, filesOver, onKeyDown, draft, onPopOut, popOut, close, senders, senderKey, setSender,
    setAddress, initial, copies, setCopies, subject, set, spellcheck, writing, running, writeError, write,
    closeWriting, voice, findBar, findField, finding, look, onFindKey, replaced, matches, match, go, openFind,
    closeFind, replaceField, replace, replaceEvery, body, setDraft, d, notice, onBodyKey, found, imageSrc,
    documentName, files, setFilesOver, putIn, setTyping, placed, snippets, templates, ai, setShowQuote, showQuote, forwarded,
    dark, offered, choice, insert, setChoice, arriving, uploading, cloud, setFileMenu, total, tooLarge, serverSaid,
    fromAddress, limit, canShare, shareAsLinks, overLimit, unshared, own, closed, closedText, exposed, moveToBcc,
    setExposureSettled, inside, fileMenu, addressError, error, encrypting, unencryptable, lookForKeys,
    toggleProtect, canSign, protecting, copyPassword, copied, looked, naming, saveTemplate, setNaming, asking,
    refused, removeLargest, backTo, anyway, fixNudge, afterword, tidy, onVoice, onVoiceSettings, send, onSendAndDone, later,
    setPicking, toggleReceipt, attach, bookingLink, setSharing, keyHere, attachedKey, toggleKey, onSaveTemplate,
    setAsking, openWriting, signing, toggleSign, toggleEncrypt, queued, status, discard, picking,
    sendLater, sharing, shareIn, discarding, discarded, setDiscarding,
  })
}

const UNMISTAKABLE = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/** A password that is easy to read out or type: 16 unambiguous letters and digits in groups of four. */
export function newPassword() {
  const characters = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => UNMISTAKABLE[b % UNMISTAKABLE.length]).join('')
  return characters.match(/.{4}/g)!.join('-')
}

// Number of members of one contact group allowed in To and Cc before the composer warns.
const EXPOSED = 10

/** The draft with any pending {first_name} (as a template leaves it) filled in from the first recipient. */
const named = (d: Draft) => {
  const first = d.to || d.cc || d.bcc
  return first && d.text.includes('{first_name}') ? { ...d, text: withFirstName(d.text, first) } : d
}

/** Whether the drag carries files (from Finder, say) rather than text or an in-app item. */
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
