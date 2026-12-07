import { session, systemPreferences, type MediaAccessPermissionRequest } from 'electron'
import { markDownloaded } from '../server/system/downloaded.ts'

export async function microphoneAccess() {
  if (process.platform === 'linux') return 'granted'
  const status = systemPreferences.getMediaAccessStatus('microphone')
  if (process.platform === 'darwin' && status === 'not-determined') return (await systemPreferences.askForMediaAccess('microphone')) ? 'granted' : 'denied'
  return status === 'unknown' ? 'granted' : status
}

const GRANTED = new Set(['media', 'clipboard-sanitized-write'])
const onlyAudio = (details: object) => ((details as MediaAccessPermissionRequest).mediaTypes ?? []).every((type) => type === 'audio')

function permitOnlyOwnPages(origin: () => string) {
  const ours = (url: string) => URL.canParse(url) && new URL(url).origin === new URL(origin()).origin
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(GRANTED.has(permission) && ours(details.requestingUrl) && (permission !== 'media' || onlyAudio(details)))
  })
  session.defaultSession.setPermissionCheckHandler((contents, permission, requestingOrigin) => GRANTED.has(permission) && ours(requestingOrigin))
}

// Electron leaves out the mark Chromium's browsers put on what they download.
function markDownloads() {
  session.defaultSession.on('will-download', (event, item) => {
    item.once('done', (done, state) => {
      if (state === 'completed') markDownloaded(item.getSavePath()).catch((error) => console.warn('Could not mark a download as downloaded', error))
    })
  })
}

const isResourcePolicy = ([name]: [string, string[]]) => name.toLowerCase() === 'cross-origin-resource-policy'

function showPicturesKeptFromOtherSites() {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const headers = Object.entries(details.responseHeaders ?? {})
    if (details.resourceType !== 'image' || !headers.some(isResourcePolicy)) return callback({ responseHeaders: details.responseHeaders })
    callback({ responseHeaders: Object.fromEntries(headers.filter((header) => !isResourcePolicy(header))) })
  })
}

export function setUpSession(origin: () => string) {
  permitOnlyOwnPages(origin)
  markDownloads()
  showPicturesKeptFromOtherSites()
}
