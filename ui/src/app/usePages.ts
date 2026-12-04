import { call } from '../api'
import { t } from '../i18n'
import { browse } from '../browser'
import { isFeed } from '../mail/threadFacts'
import { newestWith, type Thread } from '../mail/threads'
import { shownHost } from '../../../server/net/hosts.ts'
import { useData } from './data'

export function usePages() {
  const { settings, notify, bodies, desktop } = useData()

  function openPage(url: string, behind = settings.feedsBehind === true) {
    if (!desktop.open) return browse(url)
    call('POST /api/open', { url, behind }).catch((e) => notify(e.message))
  }

  async function openAction(url: string) {
    if (settings.linkSafety && (await call('POST /api/link-safety/check', { url })).length) return notify(t('This link is listed as phishing. Open the message to review its warning.'))
    openPage(url, false)
  }

  const actionOf = (thread: Thread) => newestWith(thread, (m) => m.action?.url ?? bodies.ready(m)?.action?.url)

  const opensPage = (thread: Thread) => Boolean(thread.latest.link || actionOf(thread))

  function openInBrowser(list: Thread[]) {
    const actions = list.filter((thread) => !isFeed(thread)).map(actionOf).filter((url): url is string => Boolean(url))
    const links = list.map((thread) => thread.latest.external ?? thread.latest.link).filter((link): link is string => Boolean(link))
    if (!links.length && !actions.length) return notify(list.some(isFeed) ? t('This item links to no page.') : t('This message points to no page.'))
    actions.forEach((url) => void openAction(url).catch((error) => notify(error.message)))
    links.forEach((url) => openPage(url))
    if (links.length && desktop.open && settings.feedsBehind) notify(links.length > 1 ? t('Opened {n} pages behind Dispatch', { n: links.length }) : t('Opened {site} behind Dispatch', { site: shownHost(links[0]) }))
  }

  return { openPage, opensPage, openInBrowser }
}
