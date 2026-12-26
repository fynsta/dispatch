const DONE = '✓'

export const isDone = (summary: string) => summary.startsWith(DONE)

export const unmarked = (summary: string) => (isDone(summary) ? summary.slice(DONE.length).trimStart() : summary)

export const marked = (summary: string, done: boolean) => (done ? `${DONE} ${unmarked(summary)}` : unmarked(summary))

const OPEN = '☐'
const TICKED = '☑'
export const QUICK_MINUTES = 5
export const LONGEST_TODO = 12 * 60
const HABIT = '↻'
const LINE = new RegExp(String.raw`^\s*[-*+•]\s+([${OPEN}${TICKED}])\s*(${HABIT}\s*)?(.+?)(?:\s+·\s+(\d+)\s?m)?\s*$`, 'u')
const COUNT = /\s·\s\d+$/

export type Line = { title: string; minutes: number; done: boolean; habit?: true }

export function checklist(notes: string): { lines: Line[]; rest: string } {
  const written = notes.split('\n')
  const lines: Line[] = []
  let read = 0
  for (const line of written) {
    const [, box, habit, title, minutes] = line.match(LINE) ?? []
    if (!box && line.trim()) break
    if (box) lines.push({ title, minutes: minutes ? Number(minutes) : QUICK_MINUTES, done: box === TICKED, ...(habit && { habit: true }) })
    read++
  }
  return { lines, rest: lines.length ? written.slice(read).join('\n').trim() : notes }
}

const lineText = ({ title, minutes, done, habit }: Line) => `- ${done ? TICKED : OPEN} ${habit ? `${HABIT} ` : ''}${title}${minutes === QUICK_MINUTES ? '' : ` · ${minutes}m`}`

export const withLines = (lines: Line[], rest: string) => [lines.map(lineText).join('\n'), rest].filter(Boolean).join('\n\n')

const open = (lines: Line[]) => lines.filter((line) => !line.done)

export const batchMinutes = (lines: Line[]) => Math.max(1, Math.ceil(open(lines).reduce((sum, line) => sum + line.minutes, 0) / QUICK_MINUTES)) * QUICK_MINUTES

export function batchTitle(summary: string, lines: Line[]) {
  const name = unmarked(summary).replace(COUNT, '')
  const left = open(lines).length
  return left ? `${name} · ${left}` : marked(name, true)
}

export const BATCH_TIMES = ['09:00', '13:30']

const QUARTER = 15 * 60_000

const nextQuarter = (ms: number) => Math.ceil(ms / QUARTER) * QUARTER

export function batchStart(slots: number[], now: number, dayEnds: number) {
  const ahead = slots.find((slot) => slot >= now)
  return ahead ?? (now < dayEnds ? nextQuarter(now) : slots[0])
}

export type Taken = { start: number; end: number }

export function firstFree(taken: Taken[], from: number, until: number, length: number) {
  for (let start = from; start + length <= until; start += QUARTER) if (!taken.some((t) => t.start < start + length && t.end > start)) return start
  return from
}

export const startOfSearch = (slot: number, now: number) => Math.max(slot, nextQuarter(now))

export const isAppointment = (line: { repeat: string | null; timed: boolean; location: string }) => Boolean(line.location) || Boolean(line.repeat && line.timed)
