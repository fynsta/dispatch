// Optional, local enrichment. No Tracker Radar data is downloaded or bundled by the normal build.
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { scopeOf } from './identity-import.mjs'

export function compileOwnership(raw, mapping, { permission, revision, observed } = {}) {
  if (!['licensed', 'noncommercial'].includes(permission) || !/^[a-f0-9]{40}$/.test(revision ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(observed ?? '')) throw new Error('Explicit rights, source revision and observation date are required')
  const radar = JSON.parse(raw), entities = []
  for (const [id, owner] of Object.entries(mapping)) {
    if (!/^Q\d+$/.test(id) || typeof owner !== 'string' || !Array.isArray(radar[owner]?.properties)) throw new Error(`Unknown mapping: ${id}`)
    const domains = [...new Set(radar[owner].properties.map((d) => scopeOf(d)?.host).filter(Boolean))]
    entities.push({ id, owner, domains })
  }
  if (!entities.length) throw new Error('No reviewed mappings')
  return { version: 1, source: { url: `https://github.com/duckduckgo/tracker-radar/blob/${revision}/build-data/generated/entity_map.json`,
    license: 'CC-BY-NC-SA-4.0', permission, observed, revision,
    sha256: createHash('sha256').update(raw).digest('hex'), attribution: 'DuckDuckGo Tracker Radar contributors',
    terms: 'https://github.com/duckduckgo/tracker-radar/blob/main/LICENSE' }, entities }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [input, mappingFile, output, permission, revision] = process.argv.slice(2)
  if (!output) throw new Error('Usage: node scripts/import-ownership.mjs entity_map.json reviewed-mapping.json output.json licensed|noncommercial REVISION')
  const raw = await readFile(input, 'utf8')
  const result = compileOwnership(raw, JSON.parse(await readFile(mappingFile, 'utf8')), { permission, revision, observed: new Date().toISOString().slice(0, 10) })
  await writeFile(output, JSON.stringify(result, null, 2), { flag: 'wx', mode: 0o600 })
  console.log(`Wrote ${result.entities.length} reviewed ownership supplements. Keep this separately licensed data out of default packages.`)
}
