const SERVICES: [RegExp, string][] = [
  [/(^|\.)meet\.google\.com$/, 'Google Meet'],
  [/(^|\.)zoom\.us$/, 'Zoom'],
  [/(^|\.)teams\.(microsoft|live)\.com$/, 'Teams'],
  [/(^|\.)webex\.com$/, 'Webex'],
  [/(^|\.)whereby\.com$/, 'Whereby'],
  [/(^|\.)meet\.jit\.si$/, 'Jitsi'],
  [/(^|\.)facetime\.apple\.com$/, 'FaceTime'],
]

const LINK = /https:\/\/[^\s<>"')\]]+/g

export const meetingLinksIn = (text: string) => (text.match(LINK) ?? []).filter((link) => meetingService(link))

// Outlook writes "Microsoft Teams Meeting" in the invitee's language, joining a room to it with ";".
export function placeOf(location: string, meeting?: string | null) {
  const online = meeting ? meetingService(meeting) : null
  if (!online) return { place: location, online }
  const saysOnline = (part: string) => part.toLowerCase().includes(online.toLowerCase()) || meetingService(part) === online
  return { place: location.split(';').map((part) => part.trim()).filter((part) => part && !saysOnline(part)).join('; '), online }
}

export function meetingService(url: string) {
  let host = ''
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return null
  }
  return SERVICES.find(([pattern]) => pattern.test(host))?.[1] ?? null
}

export type DialIn = {
  id: string | null
  passcode: string | null
  phone: { number: string; dial: string } | null
  pin: string | null
  numbers: string | null
}

export const PHONE = /\+\d[\d ().-]{6,}\d(?:,,[\d#*,]+)?/

const PIN = /:\s*(\d[\d ]*\d#)/
const MEETING_ID = /^.*:\s*(\d{3}(?: \d{3,4}){2,3})(?![\d#]).*$/m
const PASSCODE = /^[^:\n]+:\s*(\S+)\s*$/
const NUMBERS = /https:\/\/(?:tel\.meet\/|dialin\.teams\.microsoft\.com\/|[\w.-]*zoom\.us\/u\/)[^\s)>\]]*/i

export function dialInOf(block: string): DialIn | null {
  const pin = block.match(PIN)?.[1] ?? null
  const id = MEETING_ID.exec(block)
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
