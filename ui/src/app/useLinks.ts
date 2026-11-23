import { useEffect, useRef, useState } from 'react'
import { focusedWindow } from '../api'
import { FEEDS } from '../../../server/mail/listed.ts'
import { t } from '../i18n'
import { parseLink, resolveLink } from '../links'
import { sectionOn } from '../../../server/sections.ts'
import { offNotice, sectionOf } from './sections'
import { useData } from './data'
import { useList } from './listing'
import { useScreen } from './screen'
import { useView } from './view'
import type { useCalendar } from './useCalendar'
import type { useCompose } from './useCompose'
import type { useNavigation } from './useNavigation'
import type { useTasks } from './useTasks'

/**
 * dispatch: links (from Shortcuts or a script), and the window a link opened at one thing (see focusedWindow): it shows
 * nothing until its link `arrived`, and is `lone` when that is a single conversation, closing once the conversation leaves.
 */
export function useLinks({ composer, calendar, tasks, nav }: {
  composer: Pick<ReturnType<typeof useCompose>, 'composing' | 'writeLink'>
  calendar: Pick<ReturnType<typeof useCalendar>, 'openLink'>
  tasks: Pick<ReturnType<typeof useTasks>, 'openLink'>
  nav: Pick<ReturnType<typeof useNavigation>, 'searchFor' | 'closeSearch' | 'openMail'>
}) {
  const { accounts, folders, identities, settings, notify } = useData()
  const { setOverlay } = useScreen()
  const { view, setView } = useView()
  const { openThread, setReading } = useList()
  const [arrived, setArrived] = useState(!focusedWindow)
  const [lone, setLone] = useState(false)
  // The ID of a message of the conversation a lone window shows.
  const loneOpened = useRef<string | null>(null)

  // The list may advance to the next conversation once this one is done, deleted or moved, which isn't this window's.
  useEffect(() => {
    if (!lone) return
    const shown = loneOpened.current
    if (shown === null) loneOpened.current = openThread?.latest.id ?? null
    else if (!openThread?.messages.some((m) => m.id === shown)) window.close()
  }, [lone, openThread])

  /** Opens the composer, a search, a folder, the calendar, Tasks or a conversation, but leaves a message being written alone. */
  function openLink(url: string) {
    setArrived(true)
    const link = parseLink(url)
    if (!link) return notify(t('Dispatch does not know the link {url}.', { url }), false, 6000)
    const target = resolveLink(link, { accounts: accounts ?? [], folders, identities, current: view.account === FEEDS ? undefined : view.account })
    if ('error' in target) return notify(target.error, false, 6000)
    if ('compose' in target) return composer.writeLink(target.compose.accountId, target.compose.from, target.compose.mail)
    const to = 'calendar' in target ? 'calendar' : 'tasks' in target ? 'tasks' : 'view' in target ? sectionOf(target.view) : 'mail'
    if (!sectionOn(settings, to)) return notify(offNotice(to), false, 6000)
    if (composer.composing) return notify(t('Send or close this message first.'), false, 6000)
    if ('calendar' in target) return calendar.openLink(target.calendar)
    if ('tasks' in target) return tasks.openLink(target.tasks)
    if ('message' in target) return setOverlay(null), setLone(focusedWindow), void nav.openMail(target.message.messageId, target.message.accountId)
    setReading(false)
    if ('pick' in target) return setOverlay({ name: 'palette', text: target.pick })
    setOverlay(null)
    setView(target.view)
    if (target.search) nav.searchFor(target.search)
    else nav.closeSearch()
  }

  return { arrived, lone, openLink }
}
