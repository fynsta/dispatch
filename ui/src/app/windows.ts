import { call, CONTACTS, FEEDS, query } from '../api'
import { t } from '../i18n'
import type { Command } from '../components/Palette'
import type { View } from '../mail/Sidebar'
import type { Thread } from '../mail/threads'
import { placeOf, type Section, type SectionId } from './sections'
import type { Shared } from './shared'
import { mailOf } from './useTasks'

const isFeed = (t: Thread) => t.accountId === FEEDS

/**
 * Windows of their own, in the app: each another main window, sent where a dispatch: link says; and the links to what
 * shows, which ⇧⌘O and the sidebar open in one.
 */
export function windowLinks({
  accounts,
  notify,
  k,
  view,
  search,
  current,
  section,
  sections,
}: Pick<Shared, 'accounts' | 'notify' | 'k'> & {
  view: View
  search: string
  /** The conversation read, or else the one selected. */
  current: Thread | undefined
  section: SectionId
  sections: Section[]
}) {
  const inFeeds = section === 'feeds'

  /** Another main window, at `link`, or at the inbox without one. */
  function newWindow(link?: string) {
    call('POST /api/windows/main', link ? { link } : {}).catch((e) => notify((e as Error).message))
  }

  const addressOf = (accountId: string) => accounts?.find((a) => a.id === accountId)?.email

  /** The link to a place in the sidebar, the calendar or Tasks. */
  function linkOf(to: View | 'calendar' | 'tasks'): string | undefined {
    if (to === 'calendar' || to === 'tasks') return `dispatch://${to}`
    if (to.account === CONTACTS) return 'dispatch://people'
    if (to.account === FEEDS) return 'dispatch://feeds'
    if (to.role) return `dispatch://open?${query({ folder: to.role })}`
    return `dispatch://open${to.account ? `?${query({ account: addressOf(to.account), folder: to.folder })}` : ''}`
  }

  /** The link to a conversation: its newest message's Message-ID; none without one, or for a feed's item. */
  function linkToThread(thread: Thread | undefined) {
    const mail = thread && !isFeed(thread) ? mailOf(thread) : undefined
    return mail && `dispatch://message?${query({ id: mail.messageId, account: addressOf(thread!.accountId) })}`
  }

  /**
   * The link to what shows: the calendar, Tasks or People, the conversation open or picked in the list, or else the search
   * or the folder.
   */
  function linkHere(): string | undefined {
    if (section !== 'mail' && section !== 'feeds') return linkOf(placeOf(section))
    const conversation = linkToThread(current)
    if (conversation) return conversation
    if (search && !inFeeds) return `dispatch://search?${query({ q: search, account: view.account && addressOf(view.account) })}`
    return linkOf(view)
  }

  /** ⇧⌘O: what shows, in a new window; nothing where it can't be. */
  function openHereInWindow() {
    const link = linkHere()
    if (link) newWindow(link)
    return Boolean(link)
  }

  /** In the app: a new window, and what shows, the calendar, Tasks or People in one of their own. */
  const windowCommands = (): Command[] => {
    const here = linkHere()
    const thread = (section === 'mail' || section === 'feeds') && linkToThread(current)
    return [
      { id: 'window-new', label: t('New window'), group: t('Windows'), keys: k('window-new'), run: () => newWindow() },
      ...(here
        ? [{ id: 'window-open', label: thread ? t('Open the conversation in a new window') : t('Open in a new window'), group: t('Windows'), keys: k('window-open'), run: () => newWindow(here) }]
        : []),
      ...sections
        .filter((s) => s.inWindow && s.id !== section)
        .map((s) => ({ id: `window-${s.id}`, label: t(s.inWindow!), group: t('Windows'), run: () => newWindow(linkOf(placeOf(s.id))) })),
    ]
  }

  return { newWindow, linkOf, linkHere, openHereInWindow, commands: windowCommands }
}
