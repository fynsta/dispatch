// The services online meetings are held on, known by the host of their links. For the server and the window alike.

const SERVICES: [RegExp, string][] = [
  [/(^|\.)meet\.google\.com$/, 'Google Meet'],
  [/(^|\.)zoom\.us$/, 'Zoom'],
  [/(^|\.)teams\.(microsoft|live)\.com$/, 'Teams'],
  [/(^|\.)webex\.com$/, 'Webex'],
  [/(^|\.)whereby\.com$/, 'Whereby'],
  [/(^|\.)meet\.jit\.si$/, 'Jitsi'],
  [/(^|\.)facetime\.apple\.com$/, 'FaceTime'],
]

/** The service a meeting link opens ("Google Meet", "Zoom"); null for a link to anything else. */
export function meetingService(url: string) {
  let host = ''
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return null
  }
  return SERVICES.find(([pattern]) => pattern.test(host))?.[1] ?? null
}
