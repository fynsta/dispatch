import { useEffect, useMemo, useState } from 'react'
import { call } from '../api'
import { listed, t } from '../i18n'
import { useCalled } from '../useCalled'
import { addressedTo } from '../../../server/text/addresses.ts'
import { ownText } from './forgotten'
import { BARE_ADDRESS } from '../../../server/mail/markdown.ts'
import type { ClosedLink, Draft } from '../../../server/api/compose.js'

/**
 * Shared documents linked in the user's text that some recipients can't open, or whose readers no account can see
 * (`notShared` holds the first kind); the server is asked once the links and recipients stop changing (the `files`
 * permission).
 */
export function useClosedLinks(draft: Draft) {
  const [closed, setClosed] = useState<ClosedLink[]>([])
  const linked = useMemo(() => [...new Set([...ownText(draft.text).matchAll(new RegExp(BARE_ADDRESS, 'g'))].map((m) => m[0]))].join(' '), [draft.text])
  const everyone = addressedTo(draft).join(',')
  const asksAccess = Boolean(linked && everyone)
  useEffect(() => {
    if (!asksAccess) setClosed([])
  }, [asksAccess])
  useCalled(
    'POST /api/links/access',
    asksAccess ? [{ account: draft.accountId, links: linked.split(' '), recipients: everyone.split(',') }] : null,
    [linked, everyone, draft.accountId],
    (r) => setClosed(r.closed),
    { delay: 800 },
  )
  const closedText = (c: ClosedLink) => {
    if (!c.people) return c.name ? t('Dispatch can’t see who may open “{name}”.', { name: c.name }) : t('Dispatch can’t see who may open the document linked to.')
    const people = listed(c.people)
    return c.name ? t('“{name}” isn’t shared with {people}.', { people, name: c.name }) : t('The document linked to isn’t shared with {people}.', { people })
  }

  /** The title of a shared document for a URL pasted alone, as visible to the sending account; null for other URLs. */
  const documentName = (url: string) =>
    call('GET /api/links/name', { account: draft.accountId, url })
      .then(({ name }) => name)
      .catch(() => null)

  return { closed, notShared: closed.filter((c) => c.people), closedText, documentName }
}
