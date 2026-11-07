import { call, shownColor } from '../api'
import { t, tn } from '../i18n'
import { shown } from '../keys'
import { named } from '../components/Palette'
import type { Thread } from '../mail/threads'
import { useData } from './data'
import { useList } from './listing'
import { useScreen } from './screen'
import { useView } from './view'
import { idsOf, labelsOn, many } from './shared'
import type { Folder, Summary } from '../../../server/api/mail.js'
import { GMAIL_OWN } from '../../../server/mail/foldernames.ts'

/**
 * Gmail's labels on conversations: L's palette of them, adding and taking them off with Z to undo, and how the list and
 * reader show them. `asksFirst`, `nextAfter` and `feedsCannot` are triage's, so labelling asks and moves on as it does.
 */
export function useLabels({
  isGmail,
  asksFirst,
  nextAfter,
  feedsCannot,
}: {
  isGmail: (accountId?: string) => boolean
  asksFirst: (list: Thread[], title: string, confirm: string, run: () => void) => boolean
  nextAfter: (leaving: Set<Thread>) => Thread | undefined
  feedsCannot: (list: Thread[], saying: string) => boolean
}) {
  const { folders, refreshFolders, notify, k, nameOf } = useData()
  const { setOverlay, remember } = useScreen()
  const { view, viewKey, latestView } = useView()
  const { latestLoad, load, hold, setMessages, setSelectedId, setChecked, setConversation, openThread, openConversation } = useList()

  /** The user's own Gmail labels: folders without a role (labels on Gmail), excluding Gmail's built-in ones. */
  const labelFolders = (accountId: string, known = folders) => (known[accountId] ?? []).filter((f) => !f.role && !GMAIL_OWN.test(f.path))
  /** Labels as the list and reader display them: the label path as the name, with the label's color. */
  const shownLabels = (accountId: string, paths: string[]) => paths.map((path) => ({ name: path, color: shownColor(folders[accountId]?.find((f) => f.path === path)?.color) }))
  const labelled = (t: Thread) => labelsOn(t === openThread ? (openConversation ?? t.messages) : t.messages)

  /**
   * L: palette of the account's labels, ticked when the conversations have them. Picking one adds it, or removes it
   * if all have it, and the palette stays open for the next. An unused name creates that label. `known` is the folder
   * list just fetched, before it reaches `folders`.
   */
  function chooseLabels(list: Thread[], known: Record<string, Folder[]> = folders) {
    if (!list.length || feedsCannot(list, t('Feed items can’t be labelled.'))) return
    const accountIds = new Set(list.map((t) => t.accountId))
    if (accountIds.size > 1) return notify(t('Pick conversations from one account to label them.'))
    const [accountId] = accountIds
    if (!isGmail(accountId)) {
      const move = k('move')
      return notify(move ? t('Only Gmail has labels. {key} moves conversations to a folder.', { key: shown(move) }) : t('Only Gmail has labels.'))
    }
    const commands = labelFolders(accountId, known).map((f) => {
      const on = list.filter((t) => labelled(t).includes(f.path)).length
      const all = on === list.length
      return {
        id: f.path,
        label: f.path,
        group: nameOf(accountId),
        checked: all ? true : on ? ('some' as const) : false,
        // Removing the label of the shown list removes the conversations from it, so the palette closes too.
        run: () => relabel(list, all ? { add: [], remove: [f.path] } : { add: [f.path], remove: [] }).then((now) => (all && view.folder === f.path) || chooseLabels(now, known)),
      }
    })
    const typed = (name: string) =>
      labelFolders(accountId, known).some((f) => f.path.toLowerCase() === name.toLowerCase())
        ? null
        : {
            id: 'new-label',
            ...named('New label {name}', { name }),
            group: nameOf(accountId),
            run: async () => {
              try {
                const { path } = await call('POST /api/folders', { accountId, name, parent: null })
                const listed = await refreshFolders()
                chooseLabels(await relabel(list, { add: [path], remove: [] }), listed)
              } catch (e) {
                notify((e as Error).message)
              }
            },
          }
    setOverlay({ name: 'palette', commands, placeholder: t('Label as…'), typed })
  }

  /**
   * Adds and removes Gmail labels on conversations: applied to the list and reader at once, then sent to the server; Z
   * restores each conversation's previous labels. Removing the label of the shown list removes the conversations from
   * it. Resolves to the conversations with their new labels.
   */
  async function relabel(list: Thread[], change: { add: string[]; remove: string[] }, { undoable = true } = {}): Promise<Thread[]> {
    const labels = (change.add.length ? change.add : change.remove).join(', ')
    const [title, confirm] = change.add.length
      ? [tn(list.length, 'Label {n} conversation {labels}?', 'Label {n} conversations {labels}?', { n: many(list), labels }), t('Label')]
      : [tn(list.length, 'Take {labels} off {n} conversation?', 'Take {labels} off {n} conversations?', { n: many(list), labels }), t('Take off')]
    if (asksFirst(list, title, confirm, () => void relabel(list, change, { undoable }))) return list
    const accountId = list[0].accountId
    const before = new Map(list.map((t) => [t, labelled(t)]))
    const threadIds = new Set(list.map((t) => t.latest.threadId).filter(Boolean))
    const ids = new Set(list.flatMap((t) => t.messages.map((m) => m.id)))
    const touched = (m: Summary) => ids.has(m.id) || (m.accountId === accountId && m.threadId != null && threadIds.has(m.threadId))
    const after = (m: Summary): Summary =>
      touched(m) ? { ...m, labels: [...new Set([...(m.labels ?? []), ...change.add])].filter((l) => !change.remove.includes(l)).sort() } : m
    const leaving = view.account === accountId && change.remove.includes(view.folder ?? '')
    const labelledIn = viewKey
    if (leaving) {
      const next = nextAfter(new Set(list))
      setMessages((ms) => ms.filter((m) => !ids.has(m.id)))
      setSelectedId(next?.latest.id ?? null)
      setChecked(new Set())
    } else {
      setMessages((ms) => ms.map(after))
    }
    setConversation((c) => c && { ...c, messages: c.messages.map(after) })
    const send = (threads: Thread[], { add, remove }: typeof change) =>
      call('POST /api/labels', { accountId, conversations: threads.map((t) => ({ threadId: t.latest.threadId, ids: idsOf(t.messages), subject: t.subject })), add, remove })
    const request = send(list, change)
    hold(ids, leaving ? null : after, request)
    const several = list.length > 1
    const vars = { n: list.length, labels }
    const done = change.add.length
      ? several
        ? t('Labelled {n} conversations {labels}', vars)
        : t('Labelled {labels}', vars)
      : several
        ? t('Took {labels} off {n} conversations', vars)
        : t('Took {labels} off', vars)
    if (undoable) {
      remember({
        run: async () => {
          await request
          // Restore each conversation's previous labels: remove added labels it didn't have, re-add removed labels it had.
          const groups = Map.groupBy(list, (t) => {
            const had = before.get(t)!
            return JSON.stringify({ add: change.remove.filter((l) => had.includes(l)), remove: change.add.filter((l) => !had.includes(l)) })
          })
          for (const [key, threads] of groups) {
            const back = JSON.parse(key) as typeof change
            if (back.add.length || back.remove.length) await relabel(threads, back, { undoable: false })
          }
          if (leaving && latestView.current === labelledIn) latestLoad.current('merge')
          notify(several ? t('{n} conversations labelled as before', vars) : t('Labelled as before'))
        },
      })
      notify(done, true)
    }
    try {
      await request
    } catch (e) {
      notify((e as Error).message)
      load()
    }
    return list.map((t) => ({ ...t, messages: t.messages.map(after) }))
  }

  return { shownLabels, chooseLabels }
}
