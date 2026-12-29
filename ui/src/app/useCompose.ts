import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { call, itemOf, messageAsked } from '../api'
import { blankDraft, forwardAllDraft, identityFor, replyAs, sentAs, withFirstName, type ReplyKind } from '../compose/drafts'
import { signatureOf } from '../compose/signatures'
import { addressesIn } from '../../../server/text/addresses.ts'
import { t } from '../i18n'
import { parseMailto, type MailLink } from '../../../server/mail/mailto.ts'
import { groupOf, loadGroupAddresses } from '../people/groups'
import { plainAsMarkdown } from '../compose/editor/serialize'
import type { Answering } from '../mail/Reader'
import type { Images } from '../mail/reading'
import { feedsCannot, isFeed } from '../mail/threadFacts'
import { oldestFirst, subjectOf, type Thread } from '../mail/threads'
import { describe } from '../times'
import { useData } from './data'
import { useList } from './listing'
import { useScreen } from './screen'
import { useView } from './view'
import type { Undo } from './screen'
import type { Draft, Saved, Sent, TemplateInfo } from '../../../server/api/compose.ts'
import type { Message, Summary } from '../../../server/api/mail.ts'
import { type Attaching } from '../compose/useComposerFiles'
import { readFile } from '../files'
import type { Stored } from '../compose/useDraftSaving'
import { listedId } from '../../../server/mail/listed.ts'
import { SECOND_MS } from '../../../server/text/dates.ts'

type Composing = { draft: Draft; error?: string; attaching?: Attaching; listen?: boolean; thread?: Thread }

type Outgoing = { key: string; thread?: string; ids: string[]; shown?: Summary; state: 'sending' | 'waiting' | 'sent'; messageId?: string; at?: string }

function prefilled(blank: Draft, text: string, fields: Partial<Draft>): Draft {
  const draft = { ...blank, ...fields, text: text + blank.text }
  const { to, cc, bcc, subject, attachments } = draft
  return { ...draft, prefilled: { to, cc, bcc, subject, text, files: attachments.map((file) => file.filename) } }
}

export function useCompose({
  images,
  writingAccount,
}: {
  images: Images
  writingAccount: () => string | undefined
}) {
  const { current, openThread, openConversation, latest, reload, setMessages, setConversationAsked, askSizes } = useList()
  const askConversation = () => setConversationAsked((n) => n + 1)
  const { accountOf, folders, settings, notify, notifySent, identities, isOwn, desktop, bodies, refreshScheduled, refreshUnread } = useData()
  const { setOverlay, remember, forget } = useScreen()
  const { viewRole } = useView()
  const canOpenWindows = desktop.windows
  const [composing, setComposing] = useState<Composing | null>(null)
  const composingNow = useRef(composing)
  composingNow.current = composing
  const [outgoing, setOutgoing] = useState<Outgoing[]>([])
  const [templates, setTemplates] = useState<TemplateInfo[]>([])
  const [exposed, setExposed] = useState(false)
  const [bccRequest, setBccRequest] = useState(0)
  const askMoveToBcc = () => setBccRequest((n) => n + 1)

  const outgoingOf = (m: Summary) => (m.draft ? outgoing.find((o) => o.ids.includes(m.id)) : undefined)
  const [copiesRead, setCopiesRead] = useState(0)
  const sentHere = outgoing.filter((o) => o.thread === openThread?.id && o.state === 'sent')
  const copyOf = (o: Outgoing) => openConversation?.find((m) => m.messageId && m.messageId === o.messageId)
  const unread = sentHere.flatMap((o) => copyOf(o) ?? []).filter((m) => !bodies.ready(m))
  useEffect(() => {
    if (unread.length) Promise.allSettled(unread.map(bodies.get)).then(() => setCopiesRead((n) => n + 1))
  }, [unread.map((m) => m.id).join()])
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

  function standIn(draft: Draft, key: string) {
    const account = accountOf(draft.accountId)
    if (!account || !draft.inReplyTo || !openConversation?.some((m) => m.messageId === draft.inReplyTo)) return undefined
    const { summary, message } = sentAs(draft, account, identities[account.id] ?? [], `${account.id}::${key}`)
    bodies.keep(summary, message)
    return summary
  }

  async function editDraft(m: Summary, now = false, listen = false, thread?: Thread) {
    try {
      const draft = await call('GET /api/draft', messageAsked(m))
      if (now) send({ ...draft, kept: draft.kept ?? crypto.randomUUID() })
      else showDraft({ draft, listen, thread })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  async function reply(kind: ReplyKind, listen = false, to?: Answering) {
    const thread = current
    const account = accountOf(thread?.accountId)
    if (!thread || feedsCannot([thread], t('Feed items can’t be answered.'), notify) || !account) return
    const list = openConversation ?? thread.messages
    const target = (to && !to.message.draft && to.message) || list.findLast((m) => !m.draft) || thread.latest
    const answers = (m: Summary) => !to || target === list.findLast((m) => !m.draft) || (!!target.messageId && m.parents.at(-1) === target.messageId)
    const begun = kind !== 'forward' && !to?.part && list.findLast((m) => m.draft && answers(m))
    if (begun && kind === 'reply') return editDraft(begun, false, listen, thread)
    try {
      const message = await bodies.get(target)
      const groups = kind === 'list' || kind === 'all' ? await loadGroupAddresses() : new Map()
      const group = groupOf([...message.to, ...message.cc], isOwn, groups)
      if (kind === 'list' && !message.list && !group) return notify(t('This conversation didn’t come through a mailing list or a group.'))
      if (kind === 'list' && message.list && !message.list.post) return notify(t('{list} doesn’t accept replies.', { list: message.list.name }))
      const going = kind === 'all' ? [...message.to, ...message.cc].filter((p) => p.address && groups.has(p.address.toLowerCase())) : []
      const found = await Promise.all(going.map((g) => call('GET /api/group-members', { address: g.address! }).catch(() => ({ members: null }))))
      const members = new Set(found.flatMap((f) => (f.members ?? []).map((m) => m.address.toLowerCase())))
      const draft = withQuoteImages(
        replyAs(kind, message, account, identities[account.id] ?? [], settings.signatures, to?.part, {
          group: group && { name: group.name, address: group.address },
          members,
          isOwn,
        }, folders[account.id]?.at(target.folder)?.shared?.owner ?? undefined),
        [[target, message]],
      )
      if (begun) {
        const found = await call('GET /api/draft', messageAsked(begun))
        const has = new Set([found.to, found.cc].flatMap(addressesIn))
        if ([draft.to, draft.cc].flatMap(addressesIn).every((a) => has.has(a))) return showDraft({ draft: found, listen, thread })
      }
      if (kind !== 'forward' || !message.attachments.length || to?.part) return showDraft({ draft, listen, thread })
      showDraft({ draft, thread, attaching: { names: message.attachments.map((a) => a.filename), files: filesOf([target]) } })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  function forward(to?: Answering) {
    if (current && isFeed(current)) forwardItem(current)
    else void reply('forward', false, to)
  }

  function forwardItem(item: Thread) {
    const id = writingAccount()
    if (!id) return
    const draft = newDraft(id)
    showDraft({ draft: { ...draft, subject: item.subject, text: `${item.latest.link ?? ''}${draft.text}` } })
  }

  const withQuoteImages = (draft: Draft, quoted: [Summary, Message][]): Draft =>
    draft.quote && quoted.every(([summary, message]) => images.shows(summary, message)) ? { ...draft, quoteImages: true } : draft

  const filesOf = (messages: Summary[]) =>
    Promise.all(messages.map((m) => call('GET /api/attachments', messageAsked(m))))
      .then((files) => files.flat())
      .catch((e: Error) => e)

  async function forwardAll() {
    const thread = current
    if (thread && isFeed(thread)) return forwardItem(thread)
    const account = accountOf(thread?.accountId)
    if (!thread || !account) return
    const list = (openConversation ?? thread.messages).filter((m) => !m.draft)
    if (!list.length) return
    try {
      const messages = await Promise.all(list.map((m) => bodies.get(m)))
      const from = identityFor(messages.at(-1)!, account, identities[account.id] ?? [])
      const draft = withQuoteImages(
        forwardAllDraft(messages, account, signatureOf(settings.signatures, account.id, from), from),
        list.map((m, i) => [m, messages[i]]),
      )
      const names = messages.flatMap((m) => m.attachments.map((a) => a.filename))
      const carrying = list.filter((_, i) => messages[i].attachments.length)
      showDraft({ draft, thread, ...(names.length && { attaching: { names, files: filesOf(carrying) } }) })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  const newDraft = (accountId: string, from?: string): Draft => ({ ...blankDraft(accountId, signatureOf(settings.signatures, accountId, from)), ...(from && { from }) })

  const writeFrom = (accountId: string, to = '') => showDraft({ draft: { ...newDraft(accountId), to } })

  function compose(listen = false) {
    const id = writingAccount()
    if (id) showDraft({ draft: newDraft(id), listen })
  }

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
  async function reportBug() {
    const id = writingAccount()
    if (!id) return
    try {
      const { about, ...fields } = await call('GET /api/bug-report')
      setOverlay(null)
      showDraft({ draft: prefilled(newDraft(id), `\n\n${about}`, fields) })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  function composeInWindow() {
    const id = writingAccount()
    if (!id) return
    if (canOpenWindows) openWindow(newDraft(id))
    else compose()
  }

  function showDraft({ draft, ...rest }: Composing) {
    const shown = { ...rest, draft: { ...draft, kept: draft.kept ?? crypto.randomUUID() } }
    if (!composingNow.current) return setComposing((composingNow.current = shown))
    const aside = canOpenWindows ? openWindow : keepAside
    const { draft: kept, error, attaching } = shown
    if (!attaching) return aside(kept, error)
    attaching.files.then((files) => {
      if (!(files instanceof Error)) return aside({ ...kept, attachments: [...files, ...kept.attachments] }, error)
      notify(t('The attachments could not be added: {error}', { error: files.message }))
      aside(kept, error)
    })
  }

  function keepAside(draft: Draft, error?: string) {
    const id = draft.kept ?? crypto.randomUUID()
    const subject = subjectOf(draft.subject)
    call('POST /api/kept', { id, draft: { ...draft, kept: id }, open: false })
      .then(() => notify(error ? t('“{subject}” was not sent ({error}), and goes to Drafts.', { subject, error }) : t('“{subject}” goes to Drafts.', { subject }), false, 8 * SECOND_MS))
      .catch((e) => notify((e as Error).message))
  }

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

  async function startFrom(template: TemplateInfo) {
    try {
      const { id, name, accountId: kept, from: keptFrom, ...fields } = await call('GET /api/templates/:id', { id: template.id })
      const accountId = kept && accountOf(kept) ? kept : writingAccount()
      if (!accountId) return
      const from = accountId === kept ? keptFrom : undefined
      const draft = newDraft(accountId, from)
      const started = { ...draft, ...fields, text: withFirstName(fields.text, fields.to) + draft.text }
      if (composing) openWindow(started)
      else showDraft({ draft: started })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  function writeTo(url: string) {
    const id = writingAccount()
    if (id) writeLink(id, undefined, parseMailto(url))
  }

  function writeToFrom(url: string, accountId: string, message: Message) {
    const account = accountOf(accountId)
    if (!account) return writeTo(url)
    writeLink(account.id, identityFor(message, account, identities[account.id] ?? []), parseMailto(url))
  }

  function writeLink(accountId: string, from: string | undefined, { body: plain, ...fields }: MailLink) {
    if (composing && !canOpenWindows) return notify(fields.to ? t('Send or close this message to write to {to}.', { to: fields.to }) : t('Send or close this message to write to that link.'), false, 6 * SECOND_MS)
    const draft = prefilled(newDraft(accountId, from), plain && plainAsMarkdown(plain), fields)
    if (composing) return openWindow(draft)
    setOverlay(null)
    showDraft({ draft })
  }

  async function replyFromNotification(item: ReturnType<typeof itemOf>, text: string) {
    const account = accountOf(item.accountId)
    if (!account) return
    try {
      const message = await call('GET /api/message', messageAsked(item))
      const draft = replyAs('reply', message, account, identities[account.id] ?? [], settings.signatures, undefined, { isOwn })
      send({ ...draft, text: plainAsMarkdown(text.trim()) + draft.text })
      await call('POST /api/flag', { items: [item], flag: 'seen', value: true })
    } catch (e) {
      notify(t('The reply was not sent: {error}', { error: (e as Error).message }), false, 6 * SECOND_MS)
    }
  }

  function send(draft: Draft, back = (draft: Draft, error?: string) => showDraft({ draft, error }), saving?: Promise<Saved | undefined>) {
    const delay = settings.undoSend * SECOND_MS
    const started = Date.now()
    // Gmail's All Mail holds a copy of a reply draft while Drafts has another.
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
    let undone = false
    let handed: Promise<Sent> | null = null
    const undo: Undo = {
      run: async () => {
        clearTimeout(timer)
        undone = true
        try {
          if (handed) await call('POST /api/unschedule', { id: going.key })
        } catch (e) {
          return notify((e as Error).message)
        }
        update(null)
        settled.then((draft) => back(draft))
        notify(t('Sending undone'))
      },
    }
    const timer = setTimeout(() => forget(undo), delay)
    settled.then(async (sending) => {
      if (undone) return
      try {
        handed = call('POST /api/send', { ...sending, id: going.key, after: Math.max(0, started + delay - Date.now()) })
        const { warning, queued, messageId, undone: takenBack } = await handed
        if (takenBack) return
        forget(undo)
        if (queued) update({ state: 'waiting' })
        else {
          update({ state: 'sent', messageId, at: new Date().toISOString() })
          askConversation()
        }
        if (queued) {
          const email = accountOf(draft.accountId)?.email
          notify(email ? t('Not sent yet: {email} can’t be reached. It goes once it can.', { email }) : t('Not sent yet: its account can’t be reached. It goes once it can.'), false, 6 * SECOND_MS)
        }
        else if (warning) notify(warning, false, 6 * SECOND_MS)
        else notifySent(draft.remind ? t('Sent. It comes back {time} if nobody answers.', { time: describe(new Date(draft.remind), new Date(), { inSentence: true }) }) : t('Sent'))
        if (draft.remind || queued) refreshScheduled()
        const marks = [draft.inReplyTo && ([draft.inReplyTo, 'answered'] as const), draft.forwarding && ([draft.forwarding, 'forwarded'] as const)].filter((x) => !!x)
        if (marks.length && !queued) {
          setMessages((ms) => ms.map((m) => marks.reduce((m, [id, mark]) => (m.accountId === draft.accountId && m.messageId === id ? { ...m, [mark]: true } : m), m)))
          if (draft.inReplyTo) askSizes((n) => n + 1)
        }
        if (draft.saved && viewRole === 'drafts') latest.current.reload()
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

  async function sendLater(draft: Draft, at: Date, back = (draft: Draft, error?: string) => showDraft({ draft, error }), saving?: Promise<Saved | undefined>) {
    if (saving) draft = { ...draft, saved: await saving }
    try {
      const { id } = await call('POST /api/schedule', { draft, at: at.toISOString() })
      remember({ run: () => editScheduled(id) })
      notify(t('Scheduled for {time}', { time: describe(at, new Date(), { inSentence: true }) }), true)
      if (draft.saved && viewRole === 'drafts') latest.current.reload()
    } catch (e) {
      back(draft, (e as Error).message)
    }
  }

  async function openKept(id: string) {
    try {
      showDraft({ draft: await call('POST /api/kept/:id/open', { id }) })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  async function editScheduled(id: string) {
    try {
      showDraft({ draft: await call('POST /api/unschedule', { id }) })
      notify(t('No longer scheduled'))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  async function closeComposer(stored?: Promise<Stored>) {
    setComposing((composingNow.current = null))
    const { saved, kept } = (await stored) ?? {}
    if (kept) notify(t('Drafts can’t be reached now. It goes there once it can.'), false, 6 * SECOND_MS)
    else if (saved) notify(t('Saved to Drafts'))
    if (viewRole === 'drafts') reload()
    refreshUnread()
  }

  const closed = () => setComposing((composingNow.current = null))

  return {
    composing,
    writeFrom,
    closed,
    outgoingOf,
    sending: outgoing.some((o) => o.state === 'sending'),
    shownConversation,
    templates,
    setTemplates,
    refreshTemplates,
    saveTemplate,
    editDraft,
    reply,
    forward,
    forwardAll,
    compose,
    composeWith,
    composeInWindow,
    reportBug,
    showDraft,
    openWindow,
    startFrom,
    writeTo,
    writeToFrom,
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
