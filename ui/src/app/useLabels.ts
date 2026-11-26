import { call } from '../api'
import { shownColor } from '../../../server/mail/foldercolors.ts'
import { t, tn } from '../i18n'
import { shown } from '../keys'
import { named, type Command } from '../components/Palette'
import { idsOf, labelsOn, many, type Thread } from '../mail/threads'
import { labelView } from '../mail/folders'
import { feedsCannot } from '../mail/threadFacts'
import { sameName } from '../../../server/text/fold.ts'
import { useData } from './data'
import { useList } from './listing'
import { useScreen } from './screen'
import { useView, type View } from './view'
import { askColorFor, askRename } from './shared'
import type { Label, Summary } from '../../../server/api/mail.js'
import type { MailProvider } from '../../../server/mail/providers.ts'

type Relabelling = { add: string[]; remove: string[] }

export function useLabels({
  labelsOf,
  asksFirst,
  nextAfter,
}: {
  labelsOf: (accountId?: string) => MailProvider['labels']
  asksFirst: (list: Thread[], title: string, confirm: string, run: () => void) => boolean
  nextAfter: (leaving: Set<Thread>) => Thread | undefined
}) {
  const { labels, makeFolder, refreshFolders, accountOf, notify, k, nameOf } = useData()
  const { setOverlay, remember } = useScreen()
  const { view, setView, viewKey, latestView } = useView()
  const { latest, reload, hold, setMessages, selectThread, setChecked, setConversation, openThread, openConversation } = useList()

  const shownLabels = (accountId: string, names: string[]) => names.map((name) => ({ name, color: shownColor(labels[accountId]?.find((l) => l.name === name)?.color) }))
  const labelled = (t: Thread) => labelsOn(t === openThread ? (openConversation ?? t.messages) : t.messages)
  const isShown = (accountId: string, name: string) => {
    const account = accountOf(accountId)
    const shownThere = account && labelView(account, name)
    return Boolean(shownThere && view.account === shownThere.account && view.folder === shownThere.folder && view.label === shownThere.label)
  }

  async function makeLabel(accountId: string, name: string) {
    if (labelsOf(accountId) === 'folders') return (await makeFolder(accountId, name)).path
    await call('POST /api/categories', { accountId, name })
    await refreshFolders()
    return name.trim()
  }

  function chooseLabels(list: Thread[], known?: Label[]) {
    if (!list.length || feedsCannot(list, t('Feed items can’t be labelled.'), notify)) return
    const accountIds = new Set(list.map((t) => t.accountId))
    if (accountIds.size > 1) return notify(t('Pick conversations from one account to label them.'))
    const [accountId] = accountIds
    if (!labelsOf(accountId)) {
      const move = k('move')
      return notify(move ? t('Only Gmail and Outlook have labels. {key} moves conversations to a folder.', { key: shown(move) }) : t('Only Gmail and Outlook have labels.'))
    }
    const offered = known ?? labels[accountId] ?? []
    const commands = offered.map((l) => {
      const on = list.filter((t) => labelled(t).includes(l.name)).length
      const all = on === list.length
      return {
        id: l.name,
        label: l.name,
        group: nameOf(accountId),
        checked: all ? true : on ? ('some' as const) : false,
        run: () => relabel(list, all ? { add: [], remove: [l.name] } : { add: [l.name], remove: [] }).then((now) => (all && isShown(accountId, l.name)) || chooseLabels(now, offered)),
      }
    })
    const typed = (name: string) =>
      offered.some((l) => sameName(l.name, name))
        ? null
        : {
            id: 'new-label',
            ...named('New label {name}', { name }),
            group: nameOf(accountId),
            run: async () => {
              try {
                const made = await makeLabel(accountId, name)
                chooseLabels(await relabel(list, { add: [made], remove: [] }), [...offered, { name: made, color: null }])
              } catch (e) {
                notify((e as Error).message)
              }
            },
          }
    setOverlay({ name: 'palette', commands, placeholder: t('Label as…'), typed })
  }

  async function changeLabel(accountId: string, name: string, request: () => Promise<unknown>, shownAfter: View | null, done: string) {
    try {
      await request()
      await refreshFolders()
      if (shownAfter && isShown(accountId, name)) setView(shownAfter)
      else reload()
      notify(done)
    } catch (e) {
      notify((e as Error).message)
    }
  }

  const nameTaken = (accountId: string, name: string) => (to: string) =>
    !sameName(to, name) && labels[accountId]?.some((l) => sameName(l.name, to)) ? t('There is a label “{name}” already.', { name: to }) : null

  const renameLabel = (accountId: string, name: string) =>
    askRename(
      setOverlay,
      name,
      t('Label'),
      (to, done) => changeLabel(accountId, name, () => call('PATCH /api/categories', { accountId, name, to }), { account: accountId, label: to }, done),
      nameTaken(accountId, name),
    )

  const colorLabel = (accountId: string, name: string) =>
    askColorFor(setOverlay, name, (chosen, done) => changeLabel(accountId, name, () => call('PATCH /api/categories', { accountId, name, color: chosen && chosen.color }), null, done))

  function deleteLabel(accountId: string, name: string) {
    setOverlay({
      name: 'confirm',
      title: t('Delete the label {label}?', { label: name }),
      detail: t('It comes off all its mail.'),
      confirm: t('Delete'),
      danger: true,
      run: () => changeLabel(accountId, name, () => call('DELETE /api/categories', { accountId, name }), { account: accountId }, t('Deleted {folder}', { folder: name })),
    })
  }

  const labelMenu = (accountId: string, name: string): Command[] => [
    { id: 'menu:rename', label: t('Rename…'), group: '', run: () => renameLabel(accountId, name) },
    { id: 'menu:color', label: t('Color…'), group: '', run: () => colorLabel(accountId, name) },
    { id: 'menu:delete', label: t('Delete…'), group: '', danger: true, run: () => deleteLabel(accountId, name) },
  ]

  async function relabel(list: Thread[], change: Relabelling): Promise<Thread[]> {
    const labels = (change.add.length ? change.add : change.remove).join(', ')
    const [title, confirm] = change.add.length
      ? [tn(list.length, 'Label {n} conversation {labels}?', 'Label {n} conversations {labels}?', { n: many(list), labels }), t('Label')]
      : [tn(list.length, 'Take {labels} off {n} conversation?', 'Take {labels} off {n} conversations?', { n: many(list), labels }), t('Take off')]
    if (asksFirst(list, title, confirm, () => void relabel(list, change))) return list
    const before = new Map(list.map((t) => [t, labelled(t)]))
    const labelledIn = viewKey
    const { request, after, leaving } = applyLabels(list, change)
    const several = list.length > 1
    const vars = { n: list.length, labels }
    remember({
      run: async () => {
        await request
        const groups = Map.groupBy(list, (t) => {
          const had = before.get(t)!
          return JSON.stringify({ add: change.remove.filter((l) => had.includes(l)), remove: change.add.filter((l) => !had.includes(l)) })
        })
        for (const [key, threads] of groups) {
          const back = JSON.parse(key) as Relabelling
          if (back.add.length || back.remove.length) await settled(applyLabels(threads, back).request)
        }
        if (leaving && latestView.current === labelledIn) latest.current.refresh()
        notify(several ? t('{n} conversations labelled as before', vars) : t('Labelled as before'))
      },
    })
    notify(
      change.add.length
        ? several
          ? t('Labelled {n} conversations {labels}', vars)
          : t('Labelled {labels}', vars)
        : several
          ? t('Took {labels} off {n} conversations', vars)
          : t('Took {labels} off', vars),
      true,
    )
    await settled(request)
    return list.map((t) => ({ ...t, messages: t.messages.map(after) }))
  }

  async function settled(request: Promise<unknown>) {
    try {
      await request
    } catch (e) {
      notify((e as Error).message)
      reload()
    }
  }

  function applyLabels(list: Thread[], change: Relabelling) {
    const accountId = list[0].accountId
    const threadIds = new Set(list.map((t) => t.latest.threadId).filter(Boolean))
    const ids = new Set(list.flatMap((t) => t.messages.map((m) => m.id)))
    const touched = (m: Summary) => ids.has(m.id) || (m.accountId === accountId && m.threadId != null && threadIds.has(m.threadId))
    const after = (m: Summary): Summary =>
      touched(m) ? { ...m, labels: [...new Set([...(m.labels ?? []), ...change.add])].filter((l) => !change.remove.includes(l)).sort() } : m
    const leaving = change.remove.some((name) => isShown(accountId, name))
    if (leaving) {
      const next = nextAfter(new Set(list))
      setMessages((ms) => ms.filter((m) => !ids.has(m.id)))
      selectThread(next)
      setChecked(new Set())
    } else {
      setMessages((ms) => ms.map(after))
    }
    setConversation((c) => c && { ...c, messages: c.messages.map(after) })
    const request = call('POST /api/labels', {
      accountId,
      conversations: list.map((t) => ({ threadId: t.latest.threadId, ids: idsOf(t.messages), subject: t.subject })),
      add: change.add,
      remove: change.remove,
    })
    hold(ids, leaving ? null : after, request)
    return { request, after, leaving }
  }

  const labelAs = (list: Thread[], name: string) => void relabel(list, { add: [name], remove: [] })

  return { shownLabels, chooseLabels, labelAs, labelMenu }
}
