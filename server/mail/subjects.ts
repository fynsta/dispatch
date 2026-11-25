import { patternsFor } from '../text/languages.ts'

export const forwardSubject = (subject: string): boolean => patternsFor('forwardSubject').some((p) => p.test(subject))

export const replySubject = (subject: string): boolean => patternsFor('replySubject').some((p) => p.test(subject))

export const prefixed = (prefix: 'Re:' | 'Fwd:', subject: string) => ((prefix === 'Re:' ? replySubject : forwardSubject)(subject) ? subject : `${prefix} ${subject}`)

export function bareSubject(subject: string): string {
  const prefixes = [...patternsFor('replySubject'), ...patternsFor('forwardSubject')]
  for (let prefix = prefixes.find((p) => p.test(subject)); prefix; prefix = prefixes.find((p) => p.test(subject))) subject = subject.replace(prefix, '')
  return subject.trim()
}
