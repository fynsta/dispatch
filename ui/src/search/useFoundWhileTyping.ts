import { useMemo, useState } from 'react'
import { useCalled } from '../useCalled'
import { useNow } from '../useNow'
import { threadsOf } from '../mail/threads'
import { mailEntry, ranked, type Entry } from '../list/entries'
import { foundEntries, inScope, type SearchFound } from './results'
import type { Summary } from '../../../server/api/mail.js'
import type { SearchOrder, SearchScope } from '../../../server/api/settings.js'

const MAIL = 3
const OTHERS = 4
const PAUSE = 250

export function useFoundWhileTyping({ typed, found, scope, order }: { typed: string; found: SearchFound; scope: SearchScope; order: SearchOrder }): Entry[] {
  const now = useNow()
  const [mail, setMail] = useState<Summary[]>([])
  const asked = typed && !typed.startsWith('?') && inScope(scope, 'mail') ? typed : null
  useCalled('GET /api/messages', asked ? [{ q: asked, order }] : null, [asked, order], (page) => setMail(page.messages), { delay: PAUSE, failed: () => setMail([]) })
  return useMemo(() => {
    if (!typed || typed.startsWith('?')) return []
    const threads = asked ? ranked(threadsOf(mail).map(mailEntry), typed, order, now).slice(0, MAIL) : []
    return [...threads, ...ranked(foundEntries(found).filter((e) => inScope(scope, e.kind)), typed, order, now).slice(0, OTHERS)]
  }, [typed, asked, mail, found, scope, order, now])
}
