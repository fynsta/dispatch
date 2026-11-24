// Unicode CLDR's names for Windows' time zones, kept separate from Dispatch's code license.
import { fetched, sha256, textFrom, writeGenerated } from './data-source.mjs'

const RELEASE = 'release-48'

/** Each Windows zone's name with the IANA zone CLDR gives it for the world (territory 001). */
export function parseWindowsZones(xml) {
  const zones = {}
  for (const [, other, type] of xml.matchAll(/<mapZone other="([^"]+)" territory="001" type="([^"\s]+)"\/>/g)) zones[other] = type
  if (Object.keys(zones).length < 100) throw new Error('Incomplete CLDR data')
  return zones
}

if (import.meta.main) {
  const base = `https://raw.githubusercontent.com/unicode-org/cldr/${RELEASE}`
  const url = `${base}/common/supplemental/windowsZones.xml`
  const xml = await textFrom(process.argv[2], url)
  const zones = parseWindowsZones(xml)
  const license = await (await fetched(`${base}/LICENSE`)).text()
  const source = { url, sha256: sha256(xml), license: 'Unicode-3.0' }
  await writeGenerated(new URL('../server/calendar/data/windows-zones.js', import.meta.url), 'update-windows-zones.mjs', `${JSON.stringify(source)}\n${license}`, `export const windowsZones = ${JSON.stringify(zones, null, 2)}\n`)
  console.log(`CLDR ${RELEASE}: ${Object.keys(zones).length} Windows zones`)
}
