import { whatLineMakes } from '../server/calendar/plan.ts'
import { parseEvent, type Conventions } from '../server/text/typedTimes.ts'

export function readLine(text: string, by: Conventions, where: { plan?: string; other?: string; flipped: boolean }, now = new Date()) {
  const line = parseEvent(text, by, now)
  return { ...line, ...whatLineMakes(line, where, now) }
}
