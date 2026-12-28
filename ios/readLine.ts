import { whatLineMakes } from '../server/calendar/plan.ts'
import { systemLanguage } from '../server/text/i18n.ts'
import { parseEvent, type Conventions } from '../server/text/typedTimes.ts'

type Asked = Omit<Conventions, 'language'> & { language: string }

export function readLine(text: string, { language, ...by }: Asked, where: { plan?: string; other?: string; flipped: boolean }, at?: Date | null) {
  const now = at ?? new Date()
  const line = parseEvent(text, { ...by, language: systemLanguage([language]) }, now)
  return { ...line, ...whatLineMakes(line, where, now) }
}
