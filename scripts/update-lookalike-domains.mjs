// Majestic's daily ranking is similarity evidence, never evidence of ownership or safety.
import { readFile } from 'node:fs/promises'
import { fetched, sha256, writeGenerated } from './data-source.mjs'
import { domainToASCII } from 'node:url'
import { getDomain } from 'tldts'

const url = 'https://downloads.majestic.com/majestic_million.csv'
const raw = process.argv[2] ? await readFile(process.argv[2], 'utf8') : await (await fetched(url, { ms: 120_000 })).text()
if (raw.length > 150_000_000 || !raw.startsWith('GlobalRank,TldRank,Domain,')) throw new Error('Invalid Majestic snapshot')
const domains = new Set()
for (const line of raw.split(/\r?\n/).slice(1)) {
  const [rank, , name] = line.split(',')
  if (!name) continue
  if (!/^\d+$/.test(rank)) throw new Error('Invalid rank')
  const domain = getDomain(domainToASCII(name.toLowerCase()), { allowPrivateDomains: true })
  if (domain) domains.add(domain)
  if (domains.size === 20_000) break
}
if (domains.size !== 20_000) throw new Error('Incomplete Majestic snapshot')
const sources = { majestic: { url, retrieved: new Date().toISOString().slice(0, 10),
  sha256: sha256(raw), license: 'CC-BY-3.0',
  terms: 'https://majestic.com/reports/majestic-million', modified: 'First 20,000 unique registrable sites; IDNA and private-suffix normalization.' } }
await writeGenerated(new URL('../server/trust/data/domain-data.js', import.meta.url), 'update-lookalike-domains.mjs',
  `Majestic Million, Copyright Majestic. CC BY 3.0: https://creativecommons.org/licenses/by/3.0/\nSource: ${url}. Changes: normalized and limited to 20,000 sites. No endorsement implied.`,
  `export const sources = ${JSON.stringify(sources, null, 2)}\nexport const topCount = 1000\nexport const popularDomains = ${JSON.stringify([...domains], null, 2)}\n`)
console.log(`Wrote ${domains.size} ranked sites (1,000 edit-distance targets).`)
