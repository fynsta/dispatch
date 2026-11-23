import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { call, itemOf } from '../api'
import { blankDraft, forwardAllDraft, identityFor, replyAs, sentAs, withFirstName, type ReplyKind } from '../compose/drafts'
import { signatureOf } from '../compose/signatures'
import { folderAt } from '../mail/folders'
import { addressesIn } from '../../../server/text/addresses.ts'
import { t } from '../i18n'
import { parseMailto, type MailLink } from '../../../server/mail/mailto.ts'
import { groupOf, loadGroupAddresses } from '../people/groups'
import { computer } from '../platform'
import { plainAsMarkdown } from '../compose/rich'
import type { Images } from '../mail/reading'
import { isFeed } from '../mail/threadFacts'
import { oldestFirst, subjectOf, type Thread } from '../mail/threads'
import { describe } from '../times'
import { useData } from './data'
import { useList } from './listing'
import { useScreen } from './screen'
import { useView } from './view'
import type { Undo } from './shared'
import type { Draft, Saved, Sent, TemplateInfo } from '../../../server/api/compose.js'
import type { Message, Summary } from '../../../server/api/mail.js'
import { type Attaching } from '../compose/useComposerFiles'
import { readFile } from '../files'
import type { Stored } from '../compose/useDraftSaving'
import { listedId } from '../../../server/mail/listed.ts'

/**
 * The message in the composer, with any send error and the files of a forward still being fetched (`attaching`).
 * `thread` is the conversation it replies to or forwards; Send and mark done marks that one done.
 */
type Composing = { draft: Draft; error?: string; attaching?: Attaching; listen?: boolean; thread?: Thread }

/** The message a reply answers, chosen in the reader; `part` is the selected text to quote alone. */
export type Answering = { message: Summary; part?: string }

/**
 * A draft on its way out, as shown in conversation `thread`: `ids` are its copies there and `shown` the copy displayed.
 * `state` is 'sending' while Undo can still call it back, 'waiting' for its server, or 'sent' at `at` as `messageId`.
 */
type Outgoing = { key: string; thread?: string; ids: string[]; shown?: Summary; state: 'sending' | 'waiting' | 'sent'; messageId?: string; at?: string }

/**
 * Writing and sending: the composer, a separate window, or (where neither is possible) a draft kept locally until it
 * reaches Drafts; replies, forwards, templates and mail links; and sending, after the Undo delay or later, with the sent
 * message shown in its conversation until its copy arrives in Sent.
 */
export function useCompose({
  images,
  writingAccount,
}: {
  images: Images
  /** The account a new message would be written from: the shown one, else the first. */
  writingAccount: () => string | undefined
}) {
  const { current, openThread, openConversation, latestLoad, load, setMessages, setConversationAsked, askSizes } = useList()
  /** Refetches the open conversation, e.g. after a draft in it was sent. */
  const askConversation = () => setConversationAsked((n) => n + 1)
  const { accountOf, folders, settings, notify, notifySent, identities, isOwn, desktop, bodies, refreshScheduled, refreshUnread } = useData()
  const { setOverlay, remember, forget } = useScreen()
  const { viewRole } = useView()
  /** Whether the desktop app can open a draft in its own window. */
  const canOpenWindows = desktop.windows
  const [composing, setComposing] = useState<Composing | null>(null)
  const composingNow = useRef(composing)
  composingNow.current = composing
  const [outgoing, setOutgoing] = useState<Outgoing[]>([])
  const [templates, setTemplates] = useState<TemplateInfo[]>([])
  // Whether the composer has a contact group's people to move to Bcc, and a counter for ⌘K → Move to Bcc requests.
  const [exposed, setExposed] = useState(false)
  const [bccRequest, setBccRequest] = useState(0)
  const askMoveToBcc = () => setBccRequest((n) => n + 1)

  /** The pending send for a draft, if it has one. */
  const outgoingOf = (m: Summary) => (m.draft ? outgoing.find((o) => o.ids.includes(m.id)) : undefined)
  const [copiesRead, setCopiesRead] = useState(0)
  const sentHere = outgoing.filter((o) => o.thread === openThread?.id && o.state === 'sent')
  /** The copy in Sent of a message sent from the open conversation, once the conversation has it. */
  const copyOf = (o: Outgoing) => openConversation?.find((m) => m.messageId && m.messageId === o.messageId)
  const unread = sentHere.flatMap((o) => copyOf(o) ?? []).filter((m) => !bodies.ready(m))
  // The copy takes the place of what was shown only once its body is here, so no spinner shows in between.
  useEffect(() => {
    if (unread.length) Promise.allSettled(unread.map(bodies.get)).then(() => setCopiesRead((n) => n + 1))
  }, [unread.map((m) => m.id).join()])
  // A draft on its way shows in its conversation at once, and once sent in place of any remaining copy, until the
  // conversation has its copy in Sent.
  const shownConversation = useMemo(() => {
    if (!openConversation) return null
    const here = outgoing.filter((o) => o.thread === openThread?.id)
    const arrived = (o: Outgoing) => {
      const copy = copyOf(o)
      return !!copy && !unread.includes(copy)
    }
    const standIns = here.flatMap((o) => {
      const { shown, state, at } = o
      if (!shown || arrived(o)) return []
      if (state === 'sent') return [{ ...shown, draft: false, date: at ?? shown.date }]
      return openConversation.some((m) => m.id === shown.id) ? [] : [shown]
    })
    const hidden = (m: Summary) => sentHere.some((o) => o.ids.includes(m.id)) || unread.includes(m)
    return [...openConversation.filter((m) => !hidden(m)), ...standIns].sort(oldestFirst)
  }, [openConversation, outgoing, openThread?.id, copiesRead])

  /** For a reply to the open conversation that has no copy there yet: the message it shows as until Sent has one. */
  function standIn(draft: Draft, key: string) {
    const account = accountOf(draft.accountId)
    if (!account || !draft.inReplyTo || !openConversation?.some((m) => m.messageId === draft.inReplyTo)) return undefined
    const { summary, message } = sentAs(draft, account, identities[account.id] ?? [], `${account.id}::${key}`)
    bodies.keep(summary, message)
    return summary
  }

  /** Opens a draft in the composer (`listen` starts dictation), or with `now` sends it as is. `thread` is its conversation. */
  async function editDraft(m: Summary, now = false, listen = false, thread?: Thread) {
    try {
      const draft = await call('GET /api/draft', { account: m.accountId, folder: m.folder, uid: String(m.uid) })
      if (now) send({ ...draft, kept: draft.kept ?? crypto.randomUUID() })
      else showDraft({ draft, listen, thread })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /**
   * Starts a reply, reply all, list reply or forward of the open conversation; `listen` starts dictation. It answers
   * the newest message, or `to` (chosen in the reader), quoting only the selected text if there is some.
   */
  async function reply(kind: ReplyKind, listen = false, to?: Answering) {
    const thread = current
    if (thread && isFeed(thread)) return notify(kind === 'forward' ? t('Feed items can’t be forwarded.') : t('Feed items can’t be answered.'))
    const account = accountOf(thread?.accountId)
    if (!thread || !account) return
    // Replies go to the newest non-draft message unless one was chosen (Gmail does the same).
    const list = openConversation ?? thread.messages
    const target = (to && !to.message.draft && to.message) || list.findLast((m) => !m.draft) || thread.latest
    // An existing reply draft to the same message is reopened rather than creating a second one (like Gmail); quoting
    // selected text always starts a new one. A draft answers the message last listed in its References.
    const answers = (m: Summary) => !to || target === list.findLast((m) => !m.draft) || (!!target.messageId && m.parents.at(-1) === target.messageId)
    const begun = kind !== 'forward' && !to?.part && list.findLast((m) => m.draft && answers(m))
    if (begun && kind === 'reply') return editDraft(begun, false, listen, thread)
    try {
      const message = await bodies.get(target)
      // The group address the message came through; ⇧L replies to it when there is no mailing list.
      const groups = kind === 'list' || kind === 'all' ? await loadGroupAddresses() : new Map()
      const group = groupOf([...message.to, ...message.cc], isOwn, groups)
      if (kind === 'list' && !message.list && !group) return notify(t('This conversation didn’t come through a mailing list or a group.'))
      if (kind === 'list' && message.list && !message.list.post) return notify(t('{list} takes no replies: only its owners write to it.', { list: message.list.name }))
      // Reply all omits known members of a group address it goes to, since the group reaches them.
      const going = kind === 'all' ? [...message.to, ...message.cc].filter((p) => p.address && groups.has(p.address.toLowerCase())) : []
      const found = await Promise.all(going.map((g) => call('GET /api/group-members', { address: g.address! }).catch(() => ({ members: null }))))
      const members = new Set(found.flatMap((f) => (f.members ?? []).map((m) => m.address.toLowerCase())))
      // Sent from the address the message was sent to, with that address's signature.
      const draft = withQuoteImages(
        replyAs(kind, message, account, identities[account.id] ?? [], settings.signatures ?? {}, to?.part, {
          group: group && { name: group.name, address: group.address },
          members,
          isOwn,
        }, folderAt(folders, { account: account.id, folder: target.folder })?.shared?.owner ?? undefined),
        [[target, message]],
      )
      // Reply all and list replies reopen the existing draft only if it is addressed to everyone they would address;
      // a reply to one person doesn't count as a reply to all.
      if (begun) {
        const found = await call('GET /api/draft', { account: begun.accountId, folder: begun.folder, uid: String(begun.uid) })
        const has = new Set([found.to, found.cc ?? ''].flatMap(addressesIn))
        if ([draft.to, draft.cc ?? ''].flatMap(addressesIn).every((a) => has.has(a))) return showDraft({ draft: found, listen, thread })
      }
      // Forwarding selected text leaves out the attachments.
      if (kind !== 'forward' || !message.attachments.length || to?.part) return showDraft({ draft, listen, thread })
      // A forward opens at once; its attachments follow once fetched.
      showDraft({ draft, thread, attaching: { names: message.attachments.map((a) => a.filename), files: filesOf([target]) } })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** Enables remote images in the quote when the reader shows them for every message quoted. */
  const withQuoteImages = (draft: Draft, quoted: [Summary, Message][]): Draft =>
    draft.quote && quoted.every(([summary, message]) => images.shows(summary, message)) ? { ...draft, quoteImages: true } : draft

  /** Fetches the attachments of messages, in order, for forwarding; resolves to the Error if fetching fails. */
  const filesOf = (messages: Summary[]) =>
    Promise.all(messages.map((m) => call('GET /api/attachments', { account: m.accountId, folder: m.folder, uid: String(m.uid) })))
      .then((files) => files.flat())
      .catch((e: Error) => e)

  /** ⇧F: forwards the whole open conversation (all messages except drafts) with all their attachments. */
  async function forwardAll() {
    const thread = current
    if (thread && isFeed(thread)) return notify(t('Feed items can’t be forwarded.'))
    const account = accountOf(thread?.accountId)
    if (!thread || !account) return
    const list = (openConversation ?? thread.messages).filter((m) => !m.draft)
    if (!list.length) return
    try {
      const messages = await Promise.all(list.map((m) => bodies.get(m)))
      const from = identityFor(messages.at(-1)!, account, identities[account.id] ?? [])
      const draft = withQuoteImages(
        forwardAllDraft(messages, account, signatureOf(settings.signatures ?? {}, account.id, from), from),
        list.map((m, i) => [m, messages[i]]),
      )
      const names = messages.flatMap((m) => m.attachments.map((a) => a.filename))
      const carrying = list.filter((_, i) => messages[i].attachments.length)
      showDraft({ draft, thread, ...(names.length && { attaching: { names, files: filesOf(carrying) } }) })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** A new message from `accountId`, or its send-as address `from`, with that address's signature. */
  const newDraft = (accountId: string, from?: string): Draft => ({ ...blankDraft(accountId, signatureOf(settings.signatures ?? {}, accountId, from)), ...(from && { from }) })

  function compose(listen = false) {
    const id = writingAccount()
    if (id) showDraft({ draft: newDraft(id), listen })
  }

  /** Files dropped on the window while nothing is being written: opens a new message with them attached. */
  async function composeWith(files: FileList | File[]) {
    const id = writingAccount()
    if (!id) return
    try {
      const attachments = await Promise.all([...files].map(readFile))
      showDraft({ draft: { ...newDraft(id), attachments } })
    } catch (e) {
      notify((e as Error).message)
    }
  }
  /** Help → Report a Bug: a message to Dispatch's maker with the build, system and the newest log lines below the text. */
  async function reportBug() {
    const id = writingAccount()
    if (!id) return
    try {
      const { about, ...fields } = await call('GET /api/bug-report')
      const draft = newDraft(id)
      setOverlay(null)
      showDraft({ draft: { ...draft, ...fields, text: `\n\n${about}${draft.text}` } })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** A new message in its own window where the desktop app supports it; otherwise in the composer. */
  function composeInWindow() {
    const id = writingAccount()
    if (!id) return
    if (canOpenWindows) openWindow(newDraft(id))
    else compose()
  }

  /**
   * Shows a draft in the composer; while another is being written, in its own window, or (without windows) kept aside
   * to go to Drafts, so neither is lost. Every shown draft gets a `kept` ID under which it is stored locally.
   */
  function showDraft({ draft, ...rest }: Composing) {
    const shown = { ...rest, draft: { ...draft, kept: draft.kept ?? crypto.randomUUID() } }
    if (!composingNow.current) return setComposing((composingNow.current = shown))
    const aside = canOpenWindows ? openWindow : keepAside
    const { draft: kept, error, attaching } = shown
    if (!attaching) return aside(kept, error)
    // A forward goes aside only once its attachments are in.
    attaching.files.then((files) => {
      if (!(files instanceof Error)) return aside({ ...kept, attachments: [...files, ...kept.attachments] }, error)
      notify(t('The attachments could not be added: {error}', { error: files.message }))
      aside(kept, error)
    })
  }

  /** Keeps a draft that can't be shown anywhere on this Mac; it is saved to Drafts, and ⌘K reopens it until then. */
  function keepAside(draft: Draft, error?: string) {
    const id = draft.kept ?? crypto.randomUUID()
    const subject = subjectOf(draft.subject)
    call('POST /api/kept', { id, draft: { ...draft, kept: id }, open: false })
      .then(() => notify(error ? t('“{subject}” was not sent ({error}), and goes to Drafts.', { subject, error }) : t('“{subject}” goes to Drafts.', { subject }), false, 8000))
      .catch((e) => notify((e as Error).message))
  }

  /** Opens a draft (and its send error) in a separate window; falls back to keeping it aside if that fails. */
  function openWindow(draft: Draft, error?: string) {
    call('POST /api/windows', { draft, ...(error && { error }) }).catch(() => keepAside(draft, error))
  }

  const refreshTemplates = useCallback(() => {
    call('GET /api/templates')
      .then(setTemplates)
      .catch(() => {})
  }, [])

  async function saveTemplate(name: string, draft: Draft) {
    await call('POST /api/templates', { name, draft })
    refreshTemplates()
  }

  /** Starts a message from a template, from its saved account and address if they still exist, with the signature after its text. */
  async function startFrom(template: TemplateInfo) {
    try {
      const { id, name, accountId: kept, from: keptFrom, ...fields } = await call('GET /api/templates/:id', { id: template.id })
      const accountId = kept && accountOf(kept) ? kept : writingAccount()
      if (!accountId) return
      const from = accountId === kept ? keptFrom : undefined
      const draft = newDraft(accountId, from)
      const text = fields.to ? withFirstName(fields.text, fields.to) : fields.text
      const started = { ...draft, ...fields, text: text + draft.text }
      if (composing) openWindow(started)
      else showDraft({ draft: started })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** A mailto: link opened from outside: fills in the composer from the link, unless a message is being written. */
  function writeTo(url: string) {
    const id = writingAccount()
    if (id) writeLink(id, undefined, parseMailto(url))
  }

  /** Writes a mail link's message; while another is being written it opens in its own window where supported. */
  function writeLink(accountId: string, from: string | undefined, { body: plain, ...fields }: MailLink) {
    // A link's body is plain text; convert it so nothing is interpreted as formatting.
    const body = plain && plainAsMarkdown(plain)
    if (composing && !canOpenWindows) return notify(fields.to ? t('Send or close this message to write to {to}.', { to: fields.to }) : t('Send or close this message to write to that link.'), false, 6000)
    const draft = newDraft(accountId, from)
    if (composing) return openWindow({ ...draft, ...fields, text: body + draft.text })
    setOverlay(null)
    showDraft({ draft: { ...draft, ...fields, text: body + draft.text } })
  }

  /** Sends a reply typed into a notification: the text goes above the quote, as with R. */
  async function replyFromNotification(item: ReturnType<typeof itemOf>, text: string) {
    const account = accountOf(item.accountId)
    if (!account) return
    try {
      const message = await call('GET /api/message', { account: item.accountId, folder: item.folder, uid: String(item.uid) })
      // Sent from the address the message was sent to, with that address's signature (as R does).
      const draft = replyAs('reply', message, account, identities[account.id] ?? [], settings.signatures ?? {}, undefined, { isOwn })
      send({ ...draft, text: plainAsMarkdown(text.trim()) + draft.text })
      await call('POST /api/flag', { items: [item], flag: 'seen', value: true })
    } catch (e) {
      notify(t('The reply was not sent: {error}', { error: (e as Error).message }), false, 6000)
    }
  }

  /**
   * Sends after the Undo delay from Settings; until then Z returns the message to the composer, or to `back` (e.g.
   * the window it was sent from). A message that fails to send goes back there too. `saving` is the Drafts copy the
   * composer was still saving when it closed; the send removes it. The server holds the message for the delay, so it
   * is still sent if Dispatch quits or the window closes; Z undoes it from there.
   */
  function send(draft: Draft, back = (draft: Draft, error?: string) => showDraft({ draft, error }), saving?: Promise<Saved | undefined>) {
    const delay = (settings.undoSend ?? 5) * 1000
    const started = Date.now()
    // The draft's conversation shows it as sending, then as sent. Its copies there are the copy it was saved as, or the
    // open conversation's draft replying to the same message (Gmail's All Mail holds such a copy while Drafts has another).
    const { saved, inReplyTo } = draft
    const savedAs = saved?.uid != null && listedId({ ...saved, uid: saved.uid })
    const copies = (openConversation ?? []).filter((m) => m.draft && (m.id === savedAs || (inReplyTo && m.parents.includes(inReplyTo))))
    const key = crypto.randomUUID()
    const ids = [...(savedAs ? [savedAs] : []), ...copies.map((m) => m.id)]
    const going: Outgoing = { key, thread: openThread?.id, ids, shown: copies.find((m) => m.id === savedAs) ?? copies.at(-1) ?? standIn(draft, key), state: 'sending' }
    if (going.shown && !copies.includes(going.shown)) ids.push(going.shown.id)
    const update = (change: Partial<Outgoing> | null) =>
      setOutgoing((list) => (change ? list.map((o) => (o.key === going.key ? { ...o, ...change } : o)) : list.filter((o) => o.key !== going.key)))
    setOutgoing((list) => [...list, going])
    const settled = saving ? saving.then((saved) => ({ ...draft, saved })) : Promise.resolve(draft)
    // If undone before it reaches the server, the server never gets it.
    let undone = false
    let handed: Promise<Sent> | null = null
    const undo: Undo = {
      run: async () => {
        clearTimeout(timer)
        undone = true
        try {
          if (handed) await call('POST /api/unschedule', { id: going.key })
        } catch (e) {
          // Already sent.
          return notify((e as Error).message)
        }
        update(null)
        settled.then((draft) => back(draft))
        notify(t('Sending undone'))
      },
    }
    // Z can take it back until the delay has passed.
    const timer = setTimeout(() => forget(undo), delay)
    settled.then(async (sending) => {
      if (undone) return
      try {
        // `after` is what remains of the delay once a save in progress has finished.
        handed = call('POST /api/send', { ...sending, id: going.key, after: Math.max(0, started + delay - Date.now()) })
        // A warning (e.g. its copy is missing from Sent) still means the message went out, so the composer stays closed.
        const { warning, queued, messageId, undone: takenBack } = await handed
        if (takenBack) return
        forget(undo)
        if (queued) update({ state: 'waiting' })
        else {
          update({ state: 'sent', messageId, at: new Date().toISOString() })
          askConversation()
        }
        // If its server is unreachable it waits with the scheduled sends and goes out once the server answers.
        if (queued) {
          const email = accountOf(draft.accountId)?.email
          notify(email ? t('Not sent yet: {email} can’t be reached. It goes once it can.', { email }) : t('Not sent yet: its account can’t be reached. It goes once it can.'), false, 6000)
        }
        else if (warning) notify(warning, false, 6000)
        else notifySent(draft.remind ? t('Sent. It comes back {time} if nobody answers.', { time: describe(new Date(draft.remind), new Date(), { inSentence: true }) }) : t('Sent'))
        if (draft.remind || queued) refreshScheduled()
        // The server marks the replied-to or forwarded message; mirror that in the list at once (the conversation also gains a message).
        const marks = [draft.inReplyTo && ([draft.inReplyTo, 'answered'] as const), draft.forwarding && ([draft.forwarding, 'forwarded'] as const)].filter((x) => !!x)
        if (marks.length && !queued) {
          setMessages((ms) => ms.map((m) => marks.reduce((m, [id, mark]) => (m.accountId === draft.accountId && m.messageId === id ? { ...m, [mark]: true } : m), m)))
          if (draft.inReplyTo) askSizes((n) => n + 1)
        }
        if (draft.saved && viewRole === 'drafts') latestLoad.current()
        // The draft is gone, and with it the conversation's draft mark.
        if (draft.saved) refreshUnread()
      } catch (e) {
        forget(undo)
        update(null)
        back(sending, (e as Error).message)
      }
    })
    remember(undo)
    notify(t('Sending…'), true, delay)
  }

  /** Schedules a message for `at`; Z or the palette reopens it in the composer. */
  async function sendLater(draft: Draft, at: Date, back = (draft: Draft, error?: string) => showDraft({ draft, error }), saving?: Promise<Saved | undefined>) {
    if (saving) draft = { ...draft, saved: await saving }
    try {
      const { id } = await call('POST /api/schedule', { draft, at: at.toISOString() })
      remember({ run: () => editScheduled(id) })
      notify(t('Scheduled for {time}', { time: describe(at, new Date(), { inSentence: true }) }), true)
      if (draft.saved && viewRole === 'drafts') latestLoad.current()
    } catch (e) {
      back(draft, (e as Error).message)
    }
  }

  /** Reopens a locally kept draft in the composer, which saves it to Drafts like any other draft from then on. */
  async function openKept(id: string) {
    try {
      showDraft({ draft: await call('POST /api/kept/:id/open', { id }) })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** Takes a message off the schedule and reopens it in the composer. */
  async function editScheduled(id: string) {
    try {
      showDraft({ draft: await call('POST /api/unschedule', { id }) })
      notify(t('No longer scheduled'))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** Closes the composer immediately and reports where the draft ended up once it is stored. */
  async function closeComposer(stored?: Promise<Stored>) {
    setComposing((composingNow.current = null))
    const { saved, kept } = (await stored) ?? {}
    if (kept) notify(computer(t('Drafts can’t take it now: it’s kept on this Mac, and goes to Drafts once it can.')), false, 6000)
    else if (saved) notify(t('Saved to Drafts'))
    if (viewRole === 'drafts') load()
    refreshUnread()
  }

  /** Closes the composer as its message is sent, scheduled or popped out. */
  const closed = () => setComposing((composingNow.current = null))

  return {
    composing,
    newDraft,
    closed,
    outgoingOf,
    shownConversation,
    templates,
    setTemplates,
    refreshTemplates,
    saveTemplate,
    editDraft,
    reply,
    forwardAll,
    compose,
    composeWith,
    composeInWindow,
    reportBug,
    showDraft,
    openWindow,
    startFrom,
    writeTo,
    writeLink,
    replyFromNotification,
    send,
    sendLater,
    openKept,
    editScheduled,
    closeComposer,
    exposed,
    setExposed,
    bccRequest,
    askMoveToBcc,
  }
}
