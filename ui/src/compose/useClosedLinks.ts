import { useEffect, useMemo, useState } from 'react'
import { call } from '../api'
import { listed, t } from '../i18n'
import { useCalled } from '../useCalled'
import { addressedTo } from '../../../server/text/addresses.ts'
import { ownText } from './forgotten'
import { urlsIn } from '../../../server/text/links.ts'
import type { ClosedLink, Draft } from '../../../server/api/compose.ts'

export function useClosedLinks(draft: Draft, signature: string) {
  const [closed, setClosed] = useState<ClosedLink[]>([])
  const linked = useMemo(() => [...new Set(urlsIn(ownText(draft.text, signature)))].join(' '), [draft.text, signature])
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

  const documentName = (url: string) =>
    call('GET /api/links/name', { account: draft.accountId, url })
      .then(({ name }) => name)
      .catch(() => null)

  return { closed, notShared: closed.filter((c) => c.people), closedText, documentName }
}
