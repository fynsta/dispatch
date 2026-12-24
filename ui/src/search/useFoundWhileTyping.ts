import { useMemo, useState } from 'react'
import { useCalled } from '../useCalled'
import { useNow } from '../useNow'
import { threadsOf } from '../mail/threads'
import { mailEntry, type Entry } from '../list/entries'
import { ranked } from './ranked'
import { foundEntries, inScope, isQuestion } from './results'
import { useFound, type FindIn } from './useFound'
import type { Summary } from '../../../server/api/mail.ts'
import type { SearchOrder } from '../../../server/api/mail.ts'
import type { Person } from '../../../server/api/person.ts'
import type { SearchScope } from '../../../server/api/settings.ts'

const MAIL = 3
const OTHERS = 4
const PAUSE = 250

export function useFoundWhileTyping({ typed, findIn, scope, order, isOwn }: { typed: string; findIn: FindIn; scope: SearchScope; order: SearchOrder; isOwn: (p: Person) => boolean }): Entry[] {
  const now = useNow()
  const [mail, setMail] = useState<Summary[]>([])
  const found = useFound({ ...findIn, searched: typed, delay: PAUSE })
  const asked = typed && !isQuestion(typed) && inScope(scope, 'mail') ? typed : null
  useCalled('GET /api/messages', asked ? [{ q: asked, order }] : null, [asked, order], (page) => setMail(page.messages), { delay: PAUSE, failed: () => setMail([]) })
  return useMemo(() => {
    if (!typed || isQuestion(typed)) return []
    const threads = asked ? ranked(threadsOf(mail).map(mailEntry), typed, order, now, isOwn).slice(0, MAIL) : []
    return [...threads, ...ranked(foundEntries(found).filter((e) => inScope(scope, e.kind)), typed, order, now, isOwn).slice(0, OTHERS)]
  }, [typed, asked, mail, found, scope, order, now, isOwn])
}
