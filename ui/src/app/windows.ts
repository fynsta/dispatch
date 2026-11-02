import { call, CONTACTS, FEEDS, query } from '../api'
import { t } from '../i18n'
import type { Command } from '../components/Palette'
import type { View } from '../mail/Sidebar'
import type { Thread } from '../mail/threads'
import { placeOf, type Section, type SectionId } from './sections'
import type { Shared } from './shared'
import { mailOf } from './useTasks'

const isFeed = (t: Thread) => t.accountId === FEEDS

/** Opens extra main windows at a dispatch: link, and builds the links for what is shown (⇧⌘O, sidebar). */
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

  const addressOf = (accountId: string) => accounts?.find((a) => a.id === accountId)?.email

  /** Link to a sidebar view, the calendar or Tasks. */
  function linkOf(to: View | 'calendar' | 'tasks'): string | undefined {
    if (to === 'calendar' || to === 'tasks') return `dispatch://${to}`
    if (to.account === CONTACTS) return 'dispatch://people'
    if (to.account === FEEDS) return 'dispatch://feeds'
    if (to.role) return `dispatch://open?${query({ folder: to.role })}`
    return `dispatch://open${to.account ? `?${query({ account: addressOf(to.account), folder: to.folder })}` : ''}`
  }

  /** Link to a conversation by its newest message's Message-ID; undefined without one or for a feed item. */
  function linkToThread(thread: Thread | undefined) {
    const mail = thread && !isFeed(thread) ? mailOf(thread) : undefined
    return mail && `dispatch://message?${query({ id: mail.messageId, account: addressOf(thread!.accountId) })}`
  }

  /** Link to what is shown: the section, else the open or selected conversation, else the search, else the folder. */
  function linkHere(): string | undefined {
    if (section !== 'mail' && section !== 'feeds') return linkOf(placeOf(section))
    const conversation = linkToThread(current)
    if (conversation) return conversation
    if (search && !inFeeds) return `dispatch://search?${query({ q: search, account: view.account && addressOf(view.account) })}`
    return linkOf(view)
  }

  /** ⇧⌘O: opens what is shown in a new window; returns false when there is no link for it. */
  function openHereInWindow() {
    const link = linkHere()
    if (link) newWindow(link)
    return Boolean(link)
  }

  /** Palette commands: new window, open what is shown in one, and other sections in their own window. */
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
