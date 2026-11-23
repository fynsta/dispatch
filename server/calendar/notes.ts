// An event's notes apart from what a meeting service adds to them for joining, for the server and the window alike.
// Teams, Meet and Zoom write their blocks in the invitee's language, so they are found by their links and the shape of
// their numbers rather than by their words.

import { meetingLinksIn, meetingService } from './meetings.ts'

/** How to join a meeting by phone, and the numbers to give when joining it. */
export type DialIn = {
  id: string | null
  passcode: string | null
  /** The number as shown, and what to dial: the number with its PIN, where the block gives one. */
  phone: { number: string; dial: string } | null
  pin: string | null
  /** A page of the meeting service's numbers elsewhere. */
  numbers: string | null
}

/**
 * An event's notes as written for it, apart from the block Teams, Google Meet or Zoom adds for joining (`block`, kept
 * so it can be put back once the notes are changed) and the "Join:" line Dispatch writes (`link`).
 */
export type Notes = { notes: string; link: string | null; block: string | null; dialIn: DialIn | null }

/** The line of underscores Teams puts above and below its block. */
export const TEAMS_RULE = /_{10,}/

const JOIN_LINE = /^Join: (https?:\/\/\S+)[ \t]*$/m
const TEAMS_LINE = new RegExp(`^\\\\?${TEAMS_RULE.source}[ \\t]*$`, 'gm')
const GOOGLE_LINE = /^-::~[:~]*::-[ \t]*$/gm
const ZOOM_JOIN = /https:\/\/[\w.-]*zoom\.us\/j\/\d+/i
const PHONE = /\+\d[\d ().-]{6,}\d(?:,,[\d#*,]+)?/
// What a Zoom block holds after its link: its links, numbers and codes, each part headed by a line naming it.
const ZOOM_PART = new RegExp(String.raw`zoom|\d{4}|${PHONE.source}`, 'i')
const BETWEEN_PARTS = /^\s*-*\s*$/

export function splitNotes(description: string): Notes {
  const link = description.match(JOIN_LINE)?.[1] ?? null
  const written = link ? description.replace(JOIN_LINE, '') : description
  const at = blockIn(written)
  if (!at) return { notes: written.trim(), link, block: null, dialIn: null }
  const block = written.slice(at.start, at.end)
  return { notes: `${written.slice(0, at.start).trimEnd()}\n\n${written.slice(at.end).trimStart()}`.trim(), link, block: block.trim(), dialIn: dialInOf(block) }
}

/** Notes put back together after editing: the "Join:" line, the notes, and the meeting's block as it was. */
export const joinedNotes = ({ notes, link, block }: Omit<Notes, 'dialIn'>) => [link && `Join: ${link}`, notes.trim(), block].filter(Boolean).join('\n\n')

/** Where the meeting service's block is in the notes, from its first line to its last; null when there is none. */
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

/** Zoom's block: around its join link, the lines naming Zoom before it and those of its numbers after it. */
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

// Numbers after a label's colon, whatever the label says: digits ending in # are a PIN, groups of digits a meeting's ID.
const PIN = /:\s*(\d[\d ]*\d#)/
const MEETING_ID = /^.*:\s*(\d{3}(?: \d{3,4}){2,3})(?![\d#]).*$/m
const PASSCODE = /^[^:\n]+:\s*(\S+)\s*$/
const NUMBERS = /https:\/\/(?:tel\.meet\/|dialin\.teams\.microsoft\.com\/|[\w.-]*zoom\.us\/u\/)[^\s)>\]]*/i

function dialInOf(block: string): DialIn | null {
  const pin = block.match(PIN)?.[1] ?? null
  const id = MEETING_ID.exec(block)
  // The passcode is on the line after the meeting's ID.
  const passcode = id ? (block.slice(id.index + id[0].length + 1).split('\n')[0].match(PASSCODE)?.[1] ?? null) : null
  const [, number, tail] = block.match(PHONE)?.[0].match(/^(.*?)(,,.*)?$/) ?? []
  const dialIn = {
    id: id?.[1] ?? null,
    passcode,
    phone: number ? { number, dial: `${number.replace(/[^\d+]/g, '')}${tail ?? (pin ? `,,${pin.replace(/ /g, '')}` : '')}` } : null,
    pin,
    numbers: block.match(NUMBERS)?.[0] ?? null,
  }
  return Object.values(dialIn).some(Boolean) ? dialIn : null
}
