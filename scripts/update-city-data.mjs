// The cities places.ts finds in a station's name, with their time zones, kept separate from Dispatch's code license.
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { foldedWords } from '../server/text/fold.ts'
import { fetched, sha256, writeGenerated } from './data-source.mjs'

const CITIES = 'https://download.geonames.org/export/dump/cities15000.zip'
// A city this large keeps its names in other languages ("München", "Milano", "桂林"); a smaller one only its own.
const NAMED_WIDELY = 100_000
const LATIN = /^[\p{Script=Latin}\s'’.\-()]+$/u
const EAST_ASIAN = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+$/u

/**
 * GeoNames' cities (its tab-separated dump) as the zones they lie in and a line a city: its name, country code, the index
 * of its zone, its population and its names folded as places.ts folds a station's ("frankfurt am main|frankfurt"),
 * split by '|'.
 */
export function parseCities(text) {
  const zones = []
  const lines = []
  for (const row of text.trim().split('\n')) {
    const [, name, ascii, others, , , , , country, , , , , , population, , , zone] = row.split('\t')
    if (!zone) continue
    const more = +population >= NAMED_WIDELY ? others.split(',').filter((n) => (LATIN.test(n) && !/^[A-Z]{3,4}$/.test(n)) || EAST_ASIAN.test(n)) : []
    const names = [...new Set([name, ascii, ...more].map((n) => foldedWords(n).join(' ')).filter((n) => n.length > 2 || EAST_ASIAN.test(n)))]
    if (!names.length) continue
    if (!zones.includes(zone)) zones.push(zone)
    lines.push([name, country, zones.indexOf(zone), population, names.join('|')].join('\t'))
  }
  if (lines.length < 20_000) throw new Error('Incomplete city data')
  return { zones, cities: lines.join('\n') }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const folder = await mkdtemp(join(tmpdir(), 'geonames-'))
  try {
    const zip = join(folder, 'cities.zip')
    await writeFile(zip, Buffer.from(await (await fetched(CITIES, { ms: 120_000 })).arrayBuffer()))
    const text = execFileSync('unzip', ['-p', zip, 'cities15000.txt'], { maxBuffer: 64 * 1024 * 1024 }).toString('utf8')
    const { zones, cities } = parseCities(text)
    const source = { url: CITIES, license: 'CC-BY-4.0', by: 'GeoNames (https://www.geonames.org)', retrieved: new Date().toISOString().slice(0, 10), sha256: sha256(await readFile(zip)) }
    await writeGenerated(
      new URL('../server/bookings/data/city-data.js', import.meta.url),
      'update-city-data.mjs',
      `${JSON.stringify(source)}\nCity data by GeoNames, licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).`,
      `export const citySource = ${JSON.stringify(source)}\n` +
        `/** The time zones the cities lie in, by index. */\nexport const zones = ${JSON.stringify(zones)}\n` +
        `/** A city a line: name, country code, index of its zone, population, and its folded names split by '|'. */\nexport const cities = ${JSON.stringify(cities)}\n`,
    )
    console.log(`${cities.split('\n').length} cities in ${zones.length} zones`)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}
