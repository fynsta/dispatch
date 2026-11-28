import type { MouseEvent } from 'react'
import { call } from '../api'
import { t } from '../i18n'
import { commandHeld } from '../keys'
import type { Command } from '../components/Palette'
import type { View } from './view'
import { isFeed } from '../mail/threadFacts'
import { mailOf, type Thread } from '../mail/threads'
import { placeOf, sectionOf, type Section } from './sections'
import type { SectionId } from '../../../server/sections.ts'
import { dispatchLink, messageLink } from '../../../server/system/dispatchLinks.ts'
import type { Shared } from './screen'
import type { TaskMode } from '../tasks/tasks'

export const openHereOrInWindow = (e: MouseEvent, here: () => void, inWindow: (() => void) | undefined) => (commandHeld(e) && inWindow ? inWindow() : here())

export const windowItem = (run: (() => void) | undefined, group = ''): Command[] => (run ? [{ id: 'menu:window', label: t('Open in a new window'), group, run }] : [])

export function windowLinks({
  accountOf,
  notify,
  view,
  search,
  current,
  section,
  sections,
  opensWindows,
}: Pick<Shared, 'accountOf' | 'notify'> & {
  opensWindows: boolean
  view: View
  search: string
  current: Thread | undefined
  section: SectionId
  sections: Section[]
}) {
  const inFeeds = section === 'feeds'

  function newWindow(link?: string) {
    call('POST /api/windows/main', link ? { link } : {}).catch((e) => notify((e as Error).message))
  }

  const addressOf = (accountId: string) => accountOf(accountId)?.email

  function linkOf(to: View | 'calendar' | 'tasks' | { tasks: TaskMode }): string | undefined {
    if (to === 'calendar' || to === 'tasks') return dispatchLink(to)
    if ('tasks' in to) return dispatchLink('tasks', { view: to.tasks })
    const section = sectionOf(to)
    if (section !== 'mail') return dispatchLink(section)
    if (to.role) return dispatchLink('open', { folder: to.role })
    return dispatchLink('open', to.account ? { account: addressOf(to.account), folder: to.folder } : {})
  }

  function inWindow(to: Parameters<typeof linkOf>[0]): (() => void) | undefined {
    const link = opensWindows ? linkOf(to) : undefined
    return link ? () => newWindow(link) : undefined
  }

  function linkToThread(thread: Thread | undefined) {
    const mail = thread && !isFeed(thread) ? mailOf(thread) : undefined
    return mail && messageLink(mail.messageId, addressOf(thread!.accountId) ?? '')
  }

  function linkHere(): string | undefined {
    if (section !== 'mail' && section !== 'feeds') return linkOf(placeOf(section))
    const conversation = linkToThread(current)
    if (conversation) return conversation
    if (search && !inFeeds) return dispatchLink('search', { q: search, account: view.account && addressOf(view.account) })
    return linkOf(view)
  }

  function openHereInWindow() {
    const link = linkHere()
    if (link) newWindow(link)
    return Boolean(link)
  }

  const openHereLabel = () =>
    (section === 'mail' || section === 'feeds') && linkToThread(current) ? t('Open the conversation in a new window') : t('Open in a new window')

  const windowCommands = (): Command[] =>
    sections
      .filter((s) => s.inWindow && s.id !== section)
      .map((s) => ({ id: `window-${s.id}`, label: t(s.inWindow!), group: t('Windows'), run: () => newWindow(linkOf(placeOf(s.id))) }))

  return { newWindow, inWindow, linkHere, openHereInWindow, openHereLabel, commands: windowCommands }
}
