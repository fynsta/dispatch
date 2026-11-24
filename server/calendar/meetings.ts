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

export function meetingService(url: string) {
  let host = ''
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return null
  }
  return SERVICES.find(([pattern]) => pattern.test(host))?.[1] ?? null
}
