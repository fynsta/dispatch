import { useCallback, useMemo, useRef, useState } from 'react'
import { call, itemOf, type Draft, type Message, type Saved, type Sent, type Summary, type TemplateInfo } from '../api'
import { read, type Attaching, type Stored } from '../compose/Composer'
import { addressesIn, blankDraft, forwardAllDraft, identityFor, replyAs, signatureOf, withFirstName, type ReplyKind } from '../compose/drafts'
import { t } from '../i18n'
import { parseMailto, type MailLink } from '../compose/mailto'
import { groupOf, loadGroupAddresses } from '../people/groups'
import { computer } from '../platform'
import { plainAsMarkdown } from '../compose/rich'
import type { Images } from '../mail/reading'
import type { Thread } from '../mail/threads'
import { useData } from './data'
import { useList } from './listing'
import { useScreen } from './screen'
import { useView } from './view'
import { oldestFirst, timeOf, type Undo } from './shared'

/**
 * A message being written in the composer, with what went wrong sending it, and a forward's files on their way; `thread`
 * the conversation it answers or passes on, which Send and mark done marks done.
 */
type Composing = { draft: Draft; error?: string; attaching?: Attaching; listen?: boolean; thread?: Thread }

/** The message of a conversation a reply answers, chosen in the reader, and `part`, the text chosen in it to quote alone. */
export type Answering = { message: Summary; part?: string }

/**
 * A draft on its way out, as the conversation `thread` shows it, by the IDs of its copies there and the one it showed:
 * sending while Undo can call it back, waiting for its server, or sent at `at` as `messageId`.
 */
type Outgoing = { key: string; thread?: string; ids: string[]; shown?: Summary; state: 'sending' | 'waiting' | 'sent'; messageId?: string; at?: string }

/**
 * Writing and sending: the message in the composer, or in a window of its own beside this one, or kept on this Mac to go
 * to Drafts where neither can have it; replies, forwards, templates and mail links; and sending, after the seconds Undo
 * has, or later, with what was sent shown in its conversation until its copy in Sent is there.
 */
export function useCompose({
  images,
  writingAccount,
  feedsCannot,
}: {
  images: Images
  /** The account a message would be written from: the one shown, or the first. */
  writingAccount: () => string | undefined
  feedsCannot: (list: Thread[], saying: string) => boolean
}) {
  const { current, openThread, openConversation, latestLoad, load, setMessages, setConversationAsked, askSizes } = useList()
  /** Asks for the open conversation again, as once a draft in it was sent. */
  const askConversation = () => setConversationAsked((n) => n + 1)
  const { accounts, folders, settings, notify, identities, desktop, bodies, refreshScheduled, refreshUnread } = useData()
  const { setOverlay, remember, forget } = useScreen()
  const { viewRole } = useView()
  /** Whether the Mac app gives a draft a window of its own. */
  const canOpenWindows = desktop.windows
  const [composing, setComposing] = useState<Composing | null>(null)
  const composingNow = useRef(composing)
  composingNow.current = composing
  const [outgoing, setOutgoing] = useState<Outgoing[]>([])
  const [templates, setTemplates] = useState<TemplateInfo[]>([])

  /** The send a draft is on its way out with, if it is. */
  const outgoingOf = (m: Summary) => (m.draft ? outgoing.find((o) => o.ids.includes(m.id)) : undefined)
  // A draft sent shows as sent, in place of whatever copy of it is left, until the conversation has its copy in Sent.
  const shownConversation = useMemo(() => {
    if (!openConversation) return null
    const sent = outgoing.filter((o) => o.state === 'sent' && o.thread === openThread?.id)
    const arrived = (o: Outgoing) => openConversation.some((m) => m.messageId && m.messageId === o.messageId)
    const standIns = sent.flatMap((o) => (o.shown && !arrived(o) ? [{ ...o.shown, draft: false, date: o.at ?? o.shown.date }] : []))
    return [...openConversation.filter((m) => !sent.some((o) => o.ids.includes(m.id))), ...standIns].sort(oldestFirst)
  }, [openConversation, outgoing, openThread?.id])

  /** Opens a draft in the composer, with `listen` dictating into it, or with `now` sends it as it is; `thread` the conversation it is in. */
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
   * A reply, a reply to all or a forward of the conversation read; with `listen`, dictation starts as it opens. It answers
   * the newest message, or `to`, one chosen in the reader, quoting only the text chosen in it if there is some.
   */
  async function reply(kind: ReplyKind, listen = false, to?: Answering) {
    const thread = current
    if (thread && feedsCannot([thread], kind === 'forward' ? t('Feed items can’t be forwarded.') : t('Feed items can’t be answered.'))) return
    const account = accounts?.find((a) => a.id === thread?.accountId)
    if (!thread || !account) return
    // The newest message answers for the conversation, as in Gmail.
    const list = openConversation ?? thread.messages
    const target = (to && !to.message.draft && to.message) || list.findLast((m) => !m.draft) || thread.latest
    // A reply begun already to the same message is written on, as in Gmail, rather than another beside it; one quoting
    // text chosen is a new one. A draft answers the message it follows in its References, not the older ones before it.
    const answers = (m: Summary) => !to || target === list.findLast((m) => !m.draft) || (!!target.messageId && m.parents.at(-1) === target.messageId)
    const begun = kind !== 'forward' && !to?.part && list.findLast((m) => m.draft && answers(m))
    if (begun && kind === 'reply') return editDraft(begun, false, listen, thread)
    try {
      const message = await bodies.get(target)
      // The group address it came to you through, which ⇧L answers where no mailing list does.
      const groups = kind === 'list' || kind === 'all' ? await loadGroupAddresses() : new Map()
      const ownAddresses = new Set([account.email.toLowerCase(), ...(identities[account.id] ?? []).map((i) => i.email.toLowerCase())])
      const group = groupOf([...message.to, ...message.cc], (p) => ownAddresses.has(p.address?.toLowerCase() ?? ''), groups)
      if (kind === 'list' && !message.list && !group) return notify(t('This conversation didn’t come through a mailing list or a group.'))
      if (kind === 'list' && message.list && !message.list.post) return notify(t('{list} takes no replies: only its owners write to it.', { list: message.list.name }))
      // Reply all leaves out those known to be in a group address it goes to, as the group reaches them.
      const members = new Set<string>()
      if (kind === 'all') {
        const going = [...message.to, ...message.cc].filter((p) => p.address && groups.has(p.address.toLowerCase()))
        for (const g of going) {
          const found = await call('GET /api/group-members', { address: g.address! }).catch(() => ({ members: null }))
          for (const m of found.members ?? []) members.add(m.address.toLowerCase())
        }
      }
      // From the address it was sent to, with that address's signature.
      const draft = withQuoteImages(
        replyAs(kind, message, account, identities[account.id] ?? [], settings.signatures ?? {}, to?.part, {
          group: group && { name: group.name, address: group.address },
          members,
        }, folders[account.id]?.find((f) => f.path === target.folder)?.shared?.owner ?? undefined),
        [[target, message]],
      )
      // Reply to all and to the list carry on the reply begun only where it is written to all those they would write to:
      // a reply to one person is not one to all.
      if (begun) {
        const found = await call('GET /api/draft', { account: begun.accountId, folder: begun.folder, uid: String(begun.uid) })
        const has = new Set([found.to, found.cc ?? ''].flatMap(addressesIn))
        if ([draft.to, draft.cc ?? ''].flatMap(addressesIn).every((a) => has.has(a))) return showDraft({ draft: found, listen, thread })
      }
      // Text chosen to pass on goes without the message's files.
      if (kind !== 'forward' || !message.attachments.length || to?.part) return showDraft({ draft, listen, thread })
      // A forward opens at once, and its message's files follow.
      showDraft({ draft, thread, attaching: { names: message.attachments.map((a) => a.filename), files: filesOf([target]) } })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** A reply or forward whose quote shows the images from the web that the reader shows of every message it quotes. */
  const withQuoteImages = (draft: Draft, quoted: [Summary, Message][]): Draft =>
    draft.quote && quoted.every(([summary, message]) => images.shows(summary, message)) ? { ...draft, quoteImages: true } : draft

  /** The files of messages, to pass them on, in their order; or what went wrong fetching them. */
  const filesOf = (messages: Summary[]) =>
    Promise.all(messages.map((m) => call('GET /api/attachments', { account: m.accountId, folder: m.folder, uid: String(m.uid) })))
      .then((files) => files.flat())
      .catch((e: Error) => e)

  /** ⇧F: a forward of the whole conversation read, every message but its drafts, with all their files. */
  async function forwardAll() {
    const thread = current
    if (thread && feedsCannot([thread], t('Feed items can’t be forwarded.'))) return
    const account = accounts?.find((a) => a.id === thread?.accountId)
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

  function compose(listen = false) {
    const id = writingAccount()
    if (id) showDraft({ draft: blankDraft(id, settings.signatures?.[id]), listen })
  }

  /** Files dropped on the window, with no message being written: a new one with them attached. */
  async function composeWith(files: FileList | File[]) {
    const id = writingAccount()
    if (!id) return
    try {
      const attachments = await Promise.all([...files].map(read))
      showDraft({ draft: { ...blankDraft(id, settings.signatures?.[id]), attachments } })
    } catch (e) {
      notify((e as Error).message)
    }
  }
  /** Help → Report a Bug: a message to Dispatch's maker, below the text the build and system it ran on, and the newest of the log. */
  async function reportBug() {
    const id = writingAccount()
    if (!id) return
    try {
      const { about, ...fields } = await call('GET /api/bug-report')
      const draft = blankDraft(id, settings.signatures?.[id])
      setOverlay(null)
      showDraft({ draft: { ...draft, ...fields, text: `\n\n${about}${draft.text}` } })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** A new message in a window of its own, where the Mac app has them; else in the composer here. */
  function composeInWindow() {
    const id = writingAccount()
    if (!id) return
    if (canOpenWindows) openWindow(blankDraft(id, settings.signatures?.[id]))
    else compose()
  }

  /**
   * A draft to write on, in the composer; while another is being written there, in a window of its own, or, where there
   * are none, kept to go to Drafts, so that neither is lost. Every draft shown has an ID it is kept on this Mac by.
   */
  function showDraft({ draft, ...rest }: Composing) {
    const shown = { ...rest, draft: { ...draft, kept: draft.kept ?? crypto.randomUUID() } }
    if (!composingNow.current) return setComposing((composingNow.current = shown))
    const aside = canOpenWindows ? openWindow : keepAside
    const { draft: kept, error, attaching } = shown
    if (!attaching) return aside(kept, error)
    // A forward goes there once its files are in.
    attaching.files.then((files) => {
      if (!(files instanceof Error)) return aside({ ...kept, attachments: [...files, ...kept.attachments] }, error)
      notify(t('The attachments could not be added: {error}', { error: files.message }))
      aside(kept, error)
    })
  }

  /** A draft there is nowhere to show: kept on this Mac, which saves it to Drafts, and ⌘K opens it until then. */
  function keepAside(draft: Draft, error?: string) {
    const id = draft.kept ?? crypto.randomUUID()
    const subject = draft.subject || t('(no subject)')
    call('POST /api/kept', { id, draft: { ...draft, kept: id }, open: false })
      .then(() => notify(error ? t('“{subject}” was not sent ({error}), and goes to Drafts.', { subject, error }) : t('“{subject}” goes to Drafts.', { subject }), false, 8000))
      .catch((e) => notify((e as Error).message))
  }

  /** A draft in a window of its own, beside this one, with what went wrong sending it; here, if it cannot have one. */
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

  /** A new message from a template: from its account and address, if they are still there, with its signature after its text. */
  async function startFrom(template: TemplateInfo) {
    try {
      const { id, name, accountId: kept, from: keptFrom, ...fields } = await call('GET /api/templates/:id', { id: template.id })
      const accountId = kept && accounts?.some((a) => a.id === kept) ? kept : writingAccount()
      if (!accountId) return
      const from = accountId === kept ? keptFrom : undefined
      const draft = { ...blankDraft(accountId, signatureOf(settings.signatures ?? {}, accountId, from)), ...(from && { from }) }
      const text = fields.to ? withFirstName(fields.text, fields.to) : fields.text
      const started = { ...draft, ...fields, text: text + draft.text }
      if (composing) openWindow(started)
      else showDraft({ draft: started })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** A mail link opened elsewhere: the composer, filled in as the link says, unless a message is being written. */
  function writeTo(url: string) {
    const id = writingAccount()
    if (id) writeLink(id, undefined, parseMailto(url))
  }

  /** Written in a window of its own while a message is being written here, where the Mac app has them. */
  function writeLink(accountId: string, from: string | undefined, { body: plain, ...fields }: MailLink) {
    // A link's body is plain text: nothing in it formats.
    const body = plain && plainAsMarkdown(plain)
    if (composing && !canOpenWindows) return notify(fields.to ? t('Send or close this message to write to {to}.', { to: fields.to }) : t('Send or close this message to write to that link.'), false, 6000)
    const draft = { ...blankDraft(accountId, signatureOf(settings.signatures ?? {}, accountId, from)), ...(from && { from }) }
    if (composing) return openWindow({ ...draft, ...fields, text: body + draft.text })
    setOverlay(null)
    showDraft({ draft: { ...draft, ...fields, text: body + draft.text } })
  }

  /** A reply typed into a notification: written above the quote, as R would, and sent as the composer sends. */
  async function replyFromNotification(item: ReturnType<typeof itemOf>, text: string) {
    const account = accounts?.find((a) => a.id === item.accountId)
    if (!account) return
    try {
      const message = await call('GET /api/message', { account: item.accountId, folder: item.folder, uid: String(item.uid) })
      // From the address it was sent to, with that address's signature, as R would.
      const draft = replyAs('reply', message, account, identities[account.id] ?? [], settings.signatures ?? {})
      send({ ...draft, text: plainAsMarkdown(text.trim()) + draft.text })
    } catch (e) {
      notify(t('The reply was not sent: {error}', { error: (e as Error).message }), false, 6000)
    }
  }

  /**
   * Sends after a few seconds, as many as Settings has, in which Z brings the message back to the composer, or to
   * `back`, as to the window of its own it was sent from; one that was not sent goes back there too. `saving` is the
   * copy in Drafts the composer was still saving as it closed, for the send to remove. The server holds it for those
   * seconds, so that it goes though Dispatch quits or the window closes meanwhile; Z takes it back from there.
   */
  function send(draft: Draft, back = (draft: Draft, error?: string) => showDraft({ draft, error }), saving?: Promise<Saved | undefined>) {
    const delay = (settings.undoSend ?? 5) * 1000
    const started = Date.now()
    // The conversation the draft is in shows it on its way, and once sent as sent: the copy it was saved as, or the one of
    // the open conversation that answers what it answers, as Gmail's All Mail has it while Drafts has another.
    const { saved, inReplyTo } = draft
    const savedAs = saved && `${saved.accountId}:${saved.folder}:${saved.uid}`
    const copies = (openConversation ?? []).filter((m) => m.draft && (m.id === savedAs || (inReplyTo && m.parents.includes(inReplyTo))))
    const going: Outgoing = { key: crypto.randomUUID(), thread: openThread?.id, ids: [...(savedAs ? [savedAs] : []), ...copies.map((m) => m.id)], shown: copies.find((m) => m.id === savedAs) ?? copies.at(-1), state: 'sending' }
    const update = (change: Partial<Outgoing> | null) =>
      setOutgoing((list) => (change ? list.map((o) => (o.key === going.key ? { ...o, ...change } : o)) : list.filter((o) => o.key !== going.key)))
    setOutgoing((list) => [...list, going])
    const settled = saving ? saving.then((saved) => ({ ...draft, saved })) : Promise.resolve(draft)
    // Undone before the server had it, it never gets it.
    let undone = false
    let handed: Promise<Sent> | null = null
    const undo: Undo = {
      run: async () => {
        clearTimeout(timer)
        undone = true
        try {
          if (handed) await call('POST /api/unschedule', { id: going.key })
        } catch (e) {
          // It has gone already.
          return notify((e as Error).message)
        }
        update(null)
        settled.then((draft) => back(draft))
        notify(t('Sending undone'))
      },
    }
    // Z takes it back while the seconds last.
    const timer = setTimeout(() => forget(undo), delay)
    settled.then(async (sending) => {
      if (undone) return
      try {
        // What is left of the seconds, once a save under way has finished.
        handed = call('POST /api/send', { ...sending, id: going.key, after: Math.max(0, started + delay - Date.now()) })
        // A warning, such as its copy missing from Sent, still means it went out: the composer stays closed.
        const { warning, queued, messageId, undone: takenBack } = await handed
        if (takenBack) return
        forget(undo)
        if (queued) update({ state: 'waiting' })
        else {
          update({ state: 'sent', messageId, at: new Date().toISOString() })
          askConversation()
        }
        // Without its server, it waits with what is sent later, and goes once the server answers.
        if (queued) {
          const email = accounts?.find((a) => a.id === draft.accountId)?.email
          notify(email ? t('Not sent yet: {email} can’t be reached. It goes once it can.', { email }) : t('Not sent yet: its account can’t be reached. It goes once it can.'), false, 6000)
        }
        else if (warning) notify(warning, false, 6000)
        else notify(draft.remind ? t('Sent. It comes back {time} if nobody answers.', { time: timeOf(new Date(draft.remind)) }) : t('Sent'))
        if (draft.remind || queued) refreshScheduled()
        // The message it answers, or passes on, is marked so on the server, as the list shows at once; and the conversation has one more.
        const marks = [draft.inReplyTo && ([draft.inReplyTo, 'answered'] as const), draft.forwarding && ([draft.forwarding, 'forwarded'] as const)].filter((x) => !!x)
        if (marks.length && !queued) {
          setMessages((ms) => ms.map((m) => marks.reduce((m, [id, mark]) => (m.accountId === draft.accountId && m.messageId === id ? { ...m, [mark]: true } : m), m)))
          if (draft.inReplyTo) askSizes((n) => n + 1)
        }
        if (draft.saved && viewRole === 'drafts') latestLoad.current()
        // Its draft has gone, and with it the conversation's mark.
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

  /** Keeps a message to send at `at`; Z, or the palette, brings it back to the composer. */
  async function sendLater(draft: Draft, at: Date, back = (draft: Draft, error?: string) => showDraft({ draft, error }), saving?: Promise<Saved | undefined>) {
    if (saving) draft = { ...draft, saved: await saving }
    try {
      const { id } = await call('POST /api/schedule', { draft, at: at.toISOString() })
      remember({ run: () => editScheduled(id) })
      notify(t('Scheduled for {time}', { time: timeOf(at) }), true)
      if (draft.saved && viewRole === 'drafts') latestLoad.current()
    } catch (e) {
      back(draft, (e as Error).message)
    }
  }

  /** A draft kept on this Mac, back in the composer, which saves it to Drafts from then on as it does any. */
  async function openKept(id: string) {
    try {
      showDraft({ draft: await call('POST /api/kept/:id/open', { id }) })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** Takes a message off the schedule and back to the composer, to send it, schedule it again or keep it as a draft. */
  async function editScheduled(id: string) {
    try {
      showDraft({ draft: await call('POST /api/unschedule', { id }) })
      notify(t('No longer scheduled'))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** Closes at once; what became of the draft says so once it is stored. */
  async function closeComposer(stored?: Promise<Stored>) {
    setComposing((composingNow.current = null))
    const { saved, kept } = (await stored) ?? {}
    if (kept) notify(computer(t('Drafts can’t take it now: it’s kept on this Mac, and goes to Drafts once it can.')), false, 6000)
    else if (saved) notify(t('Saved to Drafts'))
    if (viewRole === 'drafts') load()
    refreshUnread()
  }

  /** The composer's message sent, sent later or popped out: the composer closes as it goes. */
  const closed = () => setComposing((composingNow.current = null))

  return {
    composing,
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
  }
}
