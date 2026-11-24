import { patternsFor } from '../text/languages.ts'

/* What a subject's prefixes say: a reply or a forward, in any language, since a short subject can't be language-detected. */

export const forwardSubject = (subject: string): boolean => patternsFor('forwardSubject').some((p) => p.test(subject))

export const replySubject = (subject: string): boolean => patternsFor('replySubject').some((p) => p.test(subject))

/** The subject without the reply and forward prefixes in front of it, however many. */
export function bareSubject(subject: string): string {
  const prefixes = [...patternsFor('replySubject'), ...patternsFor('forwardSubject')]
  for (let prefix = prefixes.find((p) => p.test(subject)); prefix; prefix = prefixes.find((p) => p.test(subject))) subject = subject.replace(prefix, '')
  return subject.trim()
}
