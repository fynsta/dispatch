// Official Unicode data, kept separate from Dispatch's code license.
import { readFile } from 'node:fs/promises'
import { fetched, sha256, writeGenerated } from './data-source.mjs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function parseConfusables(text) {
  const version = text.match(/^# Version: ([\d.]+)$/m)?.[1]
  if (!version) throw new Error('Unicode data has no version')
  const mapping = {}
  for (const line of text.split(/\r?\n/)) {
    const fields = line.split('#')[0].trim().split(';').map((f) => f.trim())
    if (!fields[0]) continue
    if (!/^[A-F0-9]+$/i.test(fields[0]) || !/^[A-F0-9 ]+$/i.test(fields[1]) || fields[2] !== 'MA') throw new Error('Invalid Unicode confusable row')
    mapping[String.fromCodePoint(parseInt(fields[0], 16))] = String.fromCodePoint(...fields[1].split(/\s+/).map((n) => parseInt(n, 16)))
  }
  if (Object.keys(mapping).length < 5000) throw new Error('Incomplete Unicode data')
  return { version, mapping }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const url = 'https://www.unicode.org/Public/security/18.0.0/confusables.txt'
  const text = process.argv[2] ? await readFile(process.argv[2], 'utf8') : await (await fetched(url)).text()
  const { version, mapping } = parseConfusables(text)
  if (version !== '18.0.0') throw new Error('Unexpected Unicode version')
  const license = await (await fetched('https://www.unicode.org/license.txt')).text()
  const source = { url, version, sha256: sha256(text), license: 'Unicode-3.0' }
  await writeGenerated(new URL('../server/trust/data/confusable-data.js', import.meta.url), 'update-confusables.mjs', `${JSON.stringify(source)}\n${license}`,
    `export const unicodeSource = ${JSON.stringify(source)}\nexport const confusables = ${JSON.stringify(mapping, null, 2)}\n`)
  console.log(`Unicode ${version}: ${Object.keys(mapping).length} confusable mappings`)
}
