import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const root = fileURLToPath(new URL('..', import.meta.url))

function importsOf(file: string) {
  const source = readFileSync(file, 'utf8')
  const found = [...source.matchAll(/^(?:import|export)\s(?!type\s)[^'"]*?from\s+['"](\.[^'"]+)['"]|^import\s+['"](\.[^'"]+)['"]/gm)]
  return found.map((m) => resolve(dirname(file), (m[1] ?? m[2]).replace(/\.js$/, '.ts'))).filter((path) => path.endsWith('.ts') && existsSync(path))
}

function reachable(entries: string[]) {
  const via = new Map<string, string[]>(entries.map((entry) => [entry, [entry]]))
  for (const [file, chain] of via) for (const next of importsOf(file)) if (!via.has(next)) via.set(next, [...chain, next])
  return via
}

it('keeps the main process from loading what reads the data folder', () => {
  const entries = [join(root, 'main.ts'), ...readdirSync(join(root, 'desktop')).filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts')).map((name) => join(root, 'desktop', name))]
  const reading = join(root, 'server', 'platform.ts')
  const chains = [...reachable(entries)].filter(([file]) => importsOf(file).includes(reading)).map(([, chain]) => chain.map((file) => relative(root, file)).join(' → '))
  expect(chains).toEqual([])
})
