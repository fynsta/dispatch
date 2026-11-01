// The airports and airlines flights.js checks what it reads against, kept separate from Dispatch's code license.
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const AIRPORTS = 'https://raw.githubusercontent.com/mwgg/Airports/master/airports.json'
// Each airport's size, whether airlines fly there, and its name and town as OurAirports gives them, which mwgg's data doesn't have.
const SIZES = 'https://davidmegginson.github.io/ourairports-data/airports.csv'
const SIZE = { large_airport: 2, medium_airport: 1 }
const AIRPORTS_LICENSE = 'https://raw.githubusercontent.com/mwgg/Airports/master/LICENSE'
const WIKIDATA = 'https://query.wikidata.org/sparql'
// Airlines with an IATA designator (P229) that haven't ceased (P576), with their English names.
const AIRLINES_QUERY = 'SELECT ?code ?name ?end WHERE { ?a wdt:P229 ?code . OPTIONAL { ?a wdt:P576 ?end } OPTIONAL { ?a rdfs:label ?name FILTER(lang(?name) = "en") } }'
// Names of an airline's other arms, which share its code.
const ARM = /\b(cargo|express|regional|shuttle|executive|connect|charter|virtual)\b/i

/**
 * Each airport with an IATA code: [name, city, country, time zone, size, served, also], its size 2 for a large airport, 1
 * for a medium one and 0 for others, `served` 1 where airlines fly, and `also` the words of OurAirports' name and town for it
 * that mwgg's don't have, as "Haneda" of Tokyo International.
 */
export function parseAirports(json, csv) {
  const sizes = new Map()
  for (const row of parseCsv(csv)) if (/^[A-Z]{3}$/.test(row.iata_code)) sizes.set(row.iata_code, [SIZE[row.type] ?? 0, row.scheduled_service === 'yes' ? 1 : 0, `${row.name} ${row.municipality}`])
  if (sizes.size < 5000) throw new Error('Incomplete airport sizes')
  const airports = {}
  for (const a of Object.values(json)) {
    if (!/^[A-Z]{3}$/.test(a.iata ?? '') || !a.tz) continue
    const [size, served, named] = sizes.get(a.iata) ?? [0, 0, '']
    const known = new Set(words(`${a.name} ${a.city}`))
    airports[a.iata] = [a.name, a.city || '', a.country || '', a.tz, size, served, [...new Set(words(named))].filter((w) => !known.has(w)).join(' ')]
  }
  if (Object.keys(airports).length < 5000) throw new Error('Incomplete airport data')
  return airports
}

/** A name's words, in lower case without accents. */
const words = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/** The rows of a CSV with a header, as objects; fields may be quoted, with "" for a quote. */
function parseCsv(text) {
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (field += '"'), i++
      else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') row.push(field), (field = '')
    else if (c === '\n') row.push(field), rows.push(row), (row = []), (field = '')
    else if (c !== '\r') field += c
  }
  if (field || row.length) row.push(field), rows.push(row)
  const [head, ...rest] = rows
  return rest.map((r) => Object.fromEntries(head.map((name, k) => [name, r[k] ?? ''])))
}

/** Each airline code in use: its name, or '' where airlines that are not one share it. */
export function parseAirlines(results) {
  const names = new Map()
  for (const b of results.results.bindings) {
    const code = b.code.value
    if (b.end || !/^(?:[A-Z]{2}|[A-Z]\d|\d[A-Z])$/.test(code)) continue
    const set = names.get(code) ?? new Set()
    if (b.name?.value && !ARM.test(b.name.value)) set.add(b.name.value)
    names.set(code, set)
  }
  if (names.size < 500) throw new Error('Incomplete airline data')
  return Object.fromEntries([...names].sort(([a], [b]) => a.localeCompare(b)).map(([code, set]) => [code, set.size === 1 ? [...set][0] : '']))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const read = async (url, headers = {}) => {
    const r = await fetch(url, { headers: { 'user-agent': 'Dispatch data script (https://github.com/fynsta/dispatch)', ...headers }, signal: AbortSignal.timeout(60_000) })
    if (!r.ok) throw new Error(`${url}: ${r.status}`)
    return r.text()
  }
  const airportsText = process.argv[2] ? await readFile(process.argv[2], 'utf8') : await read(AIRPORTS)
  const airlinesText = process.argv[3] ? await readFile(process.argv[3], 'utf8') : await read(`${WIKIDATA}?query=${encodeURIComponent(AIRLINES_QUERY)}`, { accept: 'application/sparql-results+json' })
  const sizesText = process.argv[4] ? await readFile(process.argv[4], 'utf8') : await read(SIZES)
  const airports = parseAirports(JSON.parse(airportsText), sizesText)
  const airlines = parseAirlines(JSON.parse(airlinesText))
  const license = await read(AIRPORTS_LICENSE)
  const retrieved = new Date().toISOString().slice(0, 10)
  const sha = (text) => createHash('sha256').update(text).digest('hex')
  const source = {
    airports: { url: AIRPORTS, license: 'MIT', retrieved, sha256: sha(airportsText) },
    sizes: { url: SIZES, license: 'Public Domain', retrieved, sha256: sha(sizesText) },
    airlines: { url: WIKIDATA, query: AIRLINES_QUERY, license: 'CC0-1.0', retrieved, sha256: sha(airlinesText) },
  }
  await writeFile(
    new URL('../server/bookings/data/flight-data.js', import.meta.url),
    `// Generated by scripts/update-flight-data.mjs.\n/*!\n${JSON.stringify(source)}\nAirports: ${license.replaceAll('*/', '* /')}\n*/\n` +
      `export const flightSource = ${JSON.stringify(source)}\n` +
      `/** By IATA code: [name, city, country, time zone, size (2 large, 1 medium, 0 other), served (1 where airlines fly), more words of its name and town]. */\nexport const airports = ${JSON.stringify(airports)}\n` +
      `/** By IATA code: the airline's name, or '' where several share the code. */\nexport const airlines = ${JSON.stringify(airlines)}\n`,
  )
  console.log(`${Object.keys(airports).length} airports, ${Object.keys(airlines).length} airline codes`)
}
