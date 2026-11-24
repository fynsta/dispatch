import { useMemo, useState } from 'react'
import { useCalled } from '../useCalled'
import { useNow } from '../useNow'
import { threadsOf, subjectOf } from '../mail/threads'
import { senderName } from '../mail/Recipients'
import { othersOf, ranked, shows, type Found, type Other } from './results'
import type { Summary } from '../../../server/api/mail.js'
import type { SearchOrder, SearchScope } from '../../../server/api/settings.js'

/** A result shown under the search field while it is typed in, which opens it straight away. */
export type Live = { key: string; kind: 'mail' | Other['kind']; title: string; about: string; open: () => void }

// How many conversations and how many other results show while typing.
const MAIL = 3
const OTHERS = 4
// How long typing pauses before the mail is searched.
const PAUSE = 250

/**
 * What the words typed so far (`typed`, '' while nothing new is) find, as `Live` rows: the newest few conversations,
 * then the events, tasks and people `found` for them, ranked, each kind as `scope` shows it. Words after ? are a
 * question, which only the full search answers.
 */
export function useLive({ typed, found, scope, order, isOwn, onMail, onOther }: {
  typed: string
  found: Found
  scope: SearchScope
  order: SearchOrder
  isOwn: Parameters<typeof senderName>[1]
  onMail: (message: Summary) => void
  onOther: (other: Other) => void
}): Live[] {
  const now = useNow()
  const [mail, setMail] = useState<Summary[]>([])
  const asked = typed && !typed.startsWith('?') && shows(scope, 'mail') ? typed : null
  useCalled('GET /api/messages', asked ? [{ q: asked }] : null, [asked], (page) => setMail(page.messages), { delay: PAUSE, failed: () => setMail([]) })
  return useMemo(() => {
    if (!typed || typed.startsWith('?')) return []
    const threads = asked ? threadsOf(mail).slice(0, MAIL) : []
    const others = ranked(othersOf(found).filter((o) => shows(scope, o.kind)), typed, order, now).slice(0, OTHERS)
    return [
      ...threads.map((thread): Live => ({ key: `mail ${thread.id}`, kind: 'mail', title: subjectOf(thread.subject), about: senderName(thread.latest.from, isOwn), open: () => onMail(thread.latest) })),
      ...others.map((other): Live => ({ key: other.id, kind: other.kind, ...describe(other), open: () => onOther(other) })),
    ]
  }, [typed, asked, mail, found, scope, order, now])
}

const describe = (o: Other) =>
  o.kind === 'event' ? { title: o.event.summary, about: o.event.location } : o.kind === 'task' ? { title: o.task.title, about: '' } : { title: o.person.name || o.person.address, about: o.person.address }
