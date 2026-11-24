import { meetingLinksIn, meetingService, PHONE } from './meetings.ts'

export type Notes = { notes: string; link: string | null; block: string | null }

export const TEAMS_RULE = /_{10,}/

const JOIN_LINE = /^Join: (https?:\/\/\S+)[ \t]*$/m
const TEAMS_LINE = new RegExp(`^\\\\?${TEAMS_RULE.source}[ \\t]*$`, 'gm')
const GOOGLE_LINE = /^-::~[:~]*::-[ \t]*$/gm
const ZOOM_JOIN = /https:\/\/[\w.-]*zoom\.us\/j\/\d+/i
const ZOOM_PART = new RegExp(String.raw`zoom|\d{4}|${PHONE.source}`, 'i')
const BETWEEN_PARTS = /^\s*-*\s*$/

export function splitNotes(description: string): Notes {
  const link = description.match(JOIN_LINE)?.[1] ?? null
  const written = link ? description.replace(JOIN_LINE, '') : description
  const at = blockIn(written)
  if (!at) return { notes: written.trim(), link, block: null }
  const block = written.slice(at.start, at.end)
  return { notes: `${written.slice(0, at.start).trimEnd()}\n\n${written.slice(at.end).trimStart()}`.trim(), link, block: block.trim() }
}

export const joinedNotes = ({ notes, link, block }: Notes) => [link && `Join: ${link}`, notes.trim(), block].filter(Boolean).join('\n\n')

function blockIn(text: string): { start: number; end: number } | null {
  for (const [line, service] of [
    [TEAMS_LINE, 'Teams'],
    [GOOGLE_LINE, 'Google Meet'],
  ] as const) {
    const lines = [...text.matchAll(line)]
    if (!lines.length) continue
    const start = lines[0].index
    const end = lines.length > 1 ? lines.at(-1)!.index + lines.at(-1)![0].length : text.length
    if (meetingLinksIn(text.slice(start, end)).some((link) => meetingService(link) === service)) return { start, end }
  }
  return zoomBlockIn(text)
}

function zoomBlockIn(text: string): { start: number; end: number } | null {
  const lines = text.split('\n')
  const join = lines.findIndex((line) => ZOOM_JOIN.test(line))
  if (join < 0) return null
  let first = join
  while (first > 0 && (/zoom/i.test(lines[first - 1]) || (!lines[first - 1].trim() && /zoom/i.test(lines[first - 2] ?? '')))) first--
  let last = join
  for (let i = join + 1; i < lines.length; i++) {
    if (BETWEEN_PARTS.test(lines[i])) continue
    const next = lines.slice(i + 1).find((line) => !BETWEEN_PARTS.test(line))
    if (!ZOOM_PART.test(lines[i]) && !(next && ZOOM_PART.test(next))) break
    last = i
  }
  const offset = (i: number) => lines.slice(0, i).reduce((sum, line) => sum + line.length + 1, 0)
  return { start: offset(first), end: offset(last) + lines[last].length }
}
