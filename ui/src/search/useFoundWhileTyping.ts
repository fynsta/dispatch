import { useMemo, useState } from 'react'
import { useCalled } from '../useCalled'
import { useNow } from '../useNow'
import { threadsOf } from '../mail/threads'
import { mailEntry, ranked, type Entry } from '../list/entries'
import { foundEntries, inScope, type SearchFound } from './results'
import type { Summary } from '../../../server/api/mail.js'
import type { SearchOrder, SearchScope } from '../../../server/api/settings.js'

// How many conversations and how many entries of other kinds show while typing.
const MAIL = 3
const OTHERS = 4
// How long typing pauses before the mail is searched.
const PAUSE = 250

/**
 * What the words typed so far (`typed`, '' while nothing new is) find, for the search field's suggestions: the newest
 * few conversations, then the events, tasks and people `found` for them, ranked, each kind as `scope` shows it. Words
 * after ? are a question, which only the full search answers.
 */
export function useFoundWhileTyping({ typed, found, scope, order }: { typed: string; found: SearchFound; scope: SearchScope; order: SearchOrder }): Entry[] {
  const now = useNow()
  const [mail, setMail] = useState<Summary[]>([])
  const asked = typed && !typed.startsWith('?') && inScope(scope, 'mail') ? typed : null
  useCalled('GET /api/messages', asked ? [{ q: asked }] : null, [asked], (page) => setMail(page.messages), { delay: PAUSE, failed: () => setMail([]) })
  return useMemo(() => {
    if (!typed || typed.startsWith('?')) return []
    const threads = asked ? threadsOf(mail).slice(0, MAIL).map(mailEntry) : []
    return [...threads, ...ranked(foundEntries(found).filter((e) => inScope(scope, e.kind)), typed, order, now).slice(0, OTHERS)]
  }, [typed, asked, mail, found, scope, order, now])
}
