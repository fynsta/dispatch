import { call, CONTACTS } from '../api'
import { FEEDS } from '../../../server/mail/listed.ts'
import { t } from '../i18n'
import type { Command } from '../components/Palette'
import type { View } from './view'
import { isFeed } from '../mail/threadFacts'
import { mailOf, type Thread } from '../mail/threads'
import { placeOf, type Section } from './sections'
import type { SectionId } from '../../../server/sections.ts'
import { dispatchLink, messageLink } from '../../../server/system/dispatchLinks.ts'
import type { Shared } from './shared'
import type { TaskMode } from '../tasks/tasks'

/** Opens extra main windows at a dispatch: link, and builds the links for what is shown (⇧⌘O, sidebar). */
export function windowLinks({
  accountOf,
  notify,
  view,
  search,
  current,
  section,
  sections,
}: Pick<Shared, 'accountOf' | 'notify'> & {
  view: View
  search: string
  /** The open conversation, else the selected one. */
  current: Thread | undefined
  section: SectionId
  sections: Section[]
}) {
  const inFeeds = section === 'feeds'

  /** Opens another main window at `link`, or at the inbox without one. */
  function newWindow(link?: string) {
    call('POST /api/windows/main', link ? { link } : {}).catch((e) => notify((e as Error).message))
  }

  const addressOf = (accountId: string) => accountOf(accountId)?.email

  /** Link to a sidebar view, the calendar, or Tasks (in one of its modes). */
  function linkOf(to: View | 'calendar' | 'tasks' | { tasks: TaskMode }): string | undefined {
    if (to === 'calendar' || to === 'tasks') return dispatchLink(to)
    if ('tasks' in to) return dispatchLink('tasks', { view: to.tasks })
    if (to.account === CONTACTS) return dispatchLink('people')
    if (to.account === FEEDS) return dispatchLink('feeds')
    if (to.role) return dispatchLink('open', { folder: to.role })
    return dispatchLink('open', to.account ? { account: addressOf(to.account), folder: to.folder } : {})
  }

  /** Link to a conversation by its newest message's Message-ID; undefined without one or for a feed item. */
  function linkToThread(thread: Thread | undefined) {
    const mail = thread && !isFeed(thread) ? mailOf(thread) : undefined
    return mail && messageLink(mail.messageId, addressOf(thread!.accountId) ?? '')
  }

  /** Link to what is shown: the section, else the open or selected conversation, else the search, else the folder. */
  function linkHere(): string | undefined {
    if (section !== 'mail' && section !== 'feeds') return linkOf(placeOf(section))
    const conversation = linkToThread(current)
    if (conversation) return conversation
    if (search && !inFeeds) return dispatchLink('search', { q: search, account: view.account && addressOf(view.account) })
    return linkOf(view)
  }

  /** ⇧⌘O: opens what is shown in a new window; returns false when there is no link for it. */
  function openHereInWindow() {
    const link = linkHere()
    if (link) newWindow(link)
    return Boolean(link)
  }

  /** What ⇧⌘O opens, as the palette names it. */
  const openHereLabel = () =>
    (section === 'mail' || section === 'feeds') && linkToThread(current) ? t('Open the conversation in a new window') : t('Open in a new window')

  /** Palette commands: the other sections, each in a window of its own. */
  const windowCommands = (): Command[] =>
    sections
      .filter((s) => s.inWindow && s.id !== section)
      .map((s) => ({ id: `window-${s.id}`, label: t(s.inWindow!), group: t('Windows'), run: () => newWindow(linkOf(placeOf(s.id))) }))

  return { newWindow, linkOf, linkHere, openHereInWindow, openHereLabel, commands: windowCommands }
}
