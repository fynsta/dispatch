// Optional, local enrichment. No Tracker Radar data is downloaded or bundled by the normal build.
import { readFile, writeFile } from 'node:fs/promises'
import { scopeOf } from './identity-import.mjs'
import { sha256, today } from './data-source.mjs'
import { isEntityId, OWNERSHIP_FILE } from '../server/trust/ownership.ts'

export function compileOwnership(raw, mapping, { permission, revision, observed } = {}) {
  if (!OWNERSHIP_FILE.permissions.includes(permission) || !/^[a-f0-9]{40}$/.test(revision ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(observed ?? '')) throw new Error('Explicit rights, source revision and observation date are required')
  const radar = JSON.parse(raw), entities = []
  for (const [id, owner] of Object.entries(mapping)) {
    if (!isEntityId(id) || typeof owner !== 'string' || !Array.isArray(radar[owner]?.properties)) throw new Error(`Unknown mapping: ${id}`)
    const domains = [...new Set(radar[owner].properties.map((d) => scopeOf(d)?.host).filter(Boolean))]
    entities.push({ id, owner, domains })
  }
  if (!entities.length) throw new Error('No reviewed mappings')
  return { version: OWNERSHIP_FILE.version, source: { url: `https://github.com/duckduckgo/tracker-radar/blob/${revision}/build-data/generated/entity_map.json`,
    license: OWNERSHIP_FILE.license, permission, observed, revision,
    sha256: sha256(raw), attribution: 'DuckDuckGo Tracker Radar contributors',
    terms: 'https://github.com/duckduckgo/tracker-radar/blob/main/LICENSE' }, entities }
}

if (import.meta.main) {
  const [input, mappingFile, output, permission, revision] = process.argv.slice(2)
  if (!output) throw new Error('Usage: node scripts/import-ownership.mjs entity_map.json reviewed-mapping.json output.json licensed|noncommercial REVISION')
  const raw = await readFile(input, 'utf8')
  const result = compileOwnership(raw, JSON.parse(await readFile(mappingFile, 'utf8')), { permission, revision, observed: today() })
  await writeFile(output, JSON.stringify(result, null, 2), { flag: 'wx', mode: 0o600 })
  console.log(`Wrote ${result.entities.length} reviewed ownership supplements. Keep this separately licensed data out of default packages.`)
}
