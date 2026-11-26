import { t } from '../i18n'
import { stepped } from '../listKeys'
import { call } from '../api'
import { FEEDS } from '../../../server/mail/listed.ts'
import { labelView, roleName, TOGETHER } from '../mail/folders'
import { roleSearch } from '../../../server/mail/foldernames.ts'
import { msOf } from '../../../server/text/dates.ts'
import type { View } from './view'
import { SECTIONS, type Section } from './sections'
import { useData } from './data'
import { useList, useLists } from './listing'
import { idQuery } from '../../../server/text/addresses.ts'
import { useScreen } from './screen'
import { listKey, useView } from './view'
import { useCalendar } from './useCalendar'
import { blurSearch, useSearching } from './useSearching'
import type { Summary } from '../../../server/api/mail.js'
import type { SectionId } from '../../../server/sections.ts'
import type { Occurrence } from '../../../server/api/calendar.js'

export function useNavigation({ together, calendar, sections, besideList, openSection }: {
  together: boolean
  calendar: Pick<ReturnType<typeof useCalendar>, 'showEvent'>
  sections: Section[]
  besideList: boolean
  openSection: (section: SectionId) => void
}) {
  const { notify, accounts, accountOf, folders } = useData()
  const { section, inFeeds, inContacts, view, setView, show, showSection, search } = useView()
  const { setOverlay } = useScreen()
  const { setReading } = useList()
  const lists = useLists()
  const searching = useSearching({ besideList })

  function showLabel(accountId: string, name: string) {
    const account = accountOf(accountId)
    if (!account) return
    setReading(false)
    show(labelView(account, name))
  }

  // Gmail's Done is not a folder but all mail outside the inbox.
  const roleViews = (role: string, candidates: string[]) =>
    candidates.flatMap((id): View[] =>
      roleSearch(accountOf(id), role) ? [{ account: id, role }] : (folders[id] ?? []).filter((f) => f.role === role).map((f) => ({ account: id, folder: f.path })),
    )

  function goTo(role: string) {
    const section = SECTIONS.find((s) => s.shortcut === role)
    if (section) return sections.some((s) => s.id === section.id) && openSection(section.id)
    if (role === 'inbox') return show(view.account && !inContacts && !inFeeds ? { account: view.account } : {})
    const candidates = inFeeds ? [FEEDS] : (accounts ?? []).filter((a) => !view.account || inContacts || a.id === view.account).map((a) => a.id)
    const found = roleViews(role, candidates)
    if (role === 'starred' && !inFeeds && candidates.length > 1 && found.length < candidates.length) show({ role })
    else if (found.length === 1) show(found[0])
    else if (found.length > 1 && together && !inFeeds && (!view.account || inContacts) && TOGETHER.includes(role)) show({ role })
    else if (found.length > 1) setOverlay({ name: 'palette', text: roleName(role) })
    else if (!inFeeds && ['starred', 'snoozed'].includes(role)) show(candidates.length === 1 ? { account: candidates[0], role } : { role })
    else notify(t('There is no {folder} folder.', { folder: roleName(role) }))
  }

  const openEvent = (o: Occurrence) => calendar.showEvent(new Date(msOf(o.start)), o.id)

  function cycleInbox(delta: number): boolean {
    if (view.folder || view.role || search || !accounts || accounts.length < 2) return false
    const inboxes: View[] = [...(together ? [{}] : []), ...accounts.map((a) => ({ account: a.id }))]
    const at = inboxes.findIndex((v) => v.account === view.account)
    if (at < 0) return false
    setView(inboxes[stepped(at, delta, inboxes.length, { wrap: true })])
    return true
  }

  const inboxFor = (accountId?: string): View => (accountId && !together ? { account: accountId } : {})

  function openAlone(message: Summary) {
    const from = section
    lists.mail.openAlone(message, () => showSection('mail'), () => showSection(from))
  }

  async function openMail(messageId: string, accountId?: string, split?: string) {
    const message = await call('GET /api/where', { messageId, ...(accountId && { account: accountId }) }).catch(() => null)
    if (message) return openAlone(message)
    const where = { ...inboxFor(accountId), ...(split && { split }) }
    const query = idQuery(messageId)
    lists.mail.pendingOpen.current = { id: '', accountId, messageId, where: listKey(where, query) }
    setView(where)
    searching.searchFor(query)
    setTimeout(blurSearch)
  }

  return { ...searching, showLabel, goTo, openEvent, cycleInbox, inboxFor, openAlone, openMail }
}
