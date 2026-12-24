import { useEffect, useRef, useState } from 'react'
import { poppedOut } from '../api'
import { t } from '../i18n'
import { parseLink, resolveLink } from './links'
import { sectionOn } from '../../../server/sections.ts'
import { offNotice } from './sections'
import { sectionOf } from '../mail/view'
import { useData } from './data'
import { useList } from './listing'
import { useScreen } from './screen'
import { useView } from './view'
import type { useCalendar } from './useCalendar'
import type { useCompose } from './useCompose'
import type { useNavigation } from './useNavigation'
import type { useTasks } from './useTasks'
import { SECOND_MS } from '../../../server/text/dates.ts'

export function useLinks({ composer, calendar, tasks, nav, writingAccount }: {
  composer: Pick<ReturnType<typeof useCompose>, 'composing' | 'writeLink'>
  calendar: Pick<ReturnType<typeof useCalendar>, 'openLink'>
  tasks: Pick<ReturnType<typeof useTasks>, 'openLink'>
  nav: Pick<ReturnType<typeof useNavigation>, 'searchFor' | 'closeSearch' | 'openMail'>
  writingAccount: () => string | undefined
}) {
  const { accounts, folders, identities, settings, notify } = useData()
  const { setOverlay } = useScreen()
  const { setView } = useView()
  const { openThread, setReading } = useList()
  const [arrived, setArrived] = useState(!poppedOut)
  const [lone, setLone] = useState(false)
  const loneOpened = useRef<string | null>(null)

  useEffect(() => {
    if (!lone) return
    const shown = loneOpened.current
    if (shown === null) loneOpened.current = openThread?.latest.id ?? null
    else if (!openThread?.messages.some((m) => m.id === shown)) window.close()
  }, [lone, openThread])

  function openLink(url: string) {
    setArrived(true)
    const link = parseLink(url)
    if (!link) return notify(t('Dispatch does not know the link {url}.', { url }), false, 6 * SECOND_MS)
    const target = resolveLink(link, { accounts: accounts ?? [], folders, identities, writingAccount: writingAccount() })
    if ('error' in target) return notify(target.error, false, 6 * SECOND_MS)
    if ('compose' in target) return composer.writeLink(target.compose.accountId, target.compose.from, target.compose.mail)
    const to = 'calendar' in target ? 'calendar' : 'tasks' in target ? 'tasks' : 'view' in target ? sectionOf(target.view) : 'mail'
    if (!sectionOn(settings, to)) return notify(offNotice(to), false, 6 * SECOND_MS)
    if (composer.composing) return notify(t('Send or close this message first.'), false, 6 * SECOND_MS)
    if ('calendar' in target) return calendar.openLink(target.calendar)
    if ('tasks' in target) return tasks.openLink(target.tasks)
    if ('message' in target) return setOverlay(null), setLone(poppedOut), void nav.openMail(target.message.messageId, target.message.accountId)
    setReading(false)
    if ('pick' in target) return setOverlay({ name: 'palette', text: target.pick })
    setOverlay(null)
    setView(target.view)
    if (target.search) nav.searchFor(target.search)
    else nav.closeSearch()
  }

  return { arrived, lone, openLink }
}
