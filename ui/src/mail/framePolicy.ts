import appFont from '@fontsource-variable/dm-sans/opsz.css?inline'

const APP_FONT_FILES = [...appFont.matchAll(/url\(["']?([^"')]+)/g)].map(([, url]) => url).filter((url) => !url.startsWith('data:')).map((url) => new URL(url, location.href).href)

const policyOf = (sources: Record<string, string[]>) =>
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; ${Object.entries(sources).map(([what, from]) => `${what} ${from.join(' ')}`).join('; ')}">`

export const nothingRemote = (allowed: string[] = []) => policyOf({ 'img-src': ['data:', 'blob:', ...allowed], 'style-src': ["'unsafe-inline'"], 'font-src': ['data:', ...APP_FONT_FILES] })

export const NO_LOOKUPS = '<meta http-equiv="x-dns-prefetch-control" content="off">'

// A source without a port matches only its scheme's own, which leaves out Dispatch's server on this computer.
const WEB = ['http://*', 'https://*']
export const WEB_ONLY = policyOf({ 'img-src': ['data:', 'blob:', ...WEB], 'media-src': ['data:', 'blob:', ...WEB], 'style-src': ["'unsafe-inline'", ...WEB], 'font-src': ['data:', ...WEB, ...APP_FONT_FILES] })
