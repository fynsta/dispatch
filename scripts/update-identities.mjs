// The seed selects subjects, never guesses domains from their names. Domain evidence comes from current statements.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { fetched, sha256, writeGenerated } from './data-source.mjs'
import { identityOf } from './identity-import.mjs'

const ids = JSON.parse(await readFile(new URL('./identity-seeds.json', import.meta.url)))
const directory = process.argv[2]
const day = new Date().toISOString().slice(0, 10)
const entities = [], sources = []
if (directory) await mkdir(directory, { recursive: true })
for (let offset = 0; offset < ids.length; offset += 40) {
  const url = new URL('https://www.wikidata.org/w/api.php')
  url.search = new URLSearchParams({ action: 'wbgetentities', ids: ids.slice(offset, offset + 40).join('|'),
    props: 'info|labels|aliases|claims', languages: 'mul|en|de', format: 'json' })
  let raw
  const file = directory && `${directory}/identities-${offset}.json`
  try { if (file) raw = await readFile(file, 'utf8') } catch {}
  if (!raw) {
    raw = await (await fetched(url)).text()
    if (file) await writeFile(file, raw)
  }
  const data = JSON.parse(raw)
  if (data.error || !data.entities) throw new Error('Incomplete Wikidata response')
  for (const entity of Object.values(data.entities)) entities.push(identityOf(entity, day))
  sources.push({ url: String(url), sha256: sha256(raw) })
}
if (entities.length !== ids.length || entities.filter((e) => e.assertions.length).length < 90) throw new Error('Incomplete identity catalogue')
const manifest = { retrieved: day, license: 'CC0-1.0', terms: 'https://www.wikidata.org/wiki/Wikidata:Licensing', sources }
// Review new assertions before shipping.
await writeGenerated(new URL('../server/trust/data/identity-data.js', import.meta.url), 'update-identities.mjs', 'Wikidata structured data: CC0-1.0. https://www.wikidata.org/wiki/Wikidata:Licensing',
  `export const identitySource = ${JSON.stringify(manifest, null, 2)}\nexport const identities = ${JSON.stringify(entities, null, 2)}\n`)
console.log(`Wrote ${entities.length} identities, ${entities.reduce((sum, e) => sum + e.assertions.length, 0)} exact-domain assertions.`)
