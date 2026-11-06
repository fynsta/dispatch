import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const root = fileURLToPath(new URL('..', import.meta.url))

// What a file loads when it runs: its `import` and `export … from` lines, except type-only ones.
function importsOf(file: string) {
  const source = readFileSync(file, 'utf8')
  const found = [...source.matchAll(/^(?:import|export)\s(?!type\s)[^'"]*?from\s+['"](\.[^'"]+)['"]|^import\s+['"](\.[^'"]+)['"]/gm)]
  return found.map((m) => resolve(dirname(file), (m[1] ?? m[2]).replace(/\.js$/, '.ts'))).filter((path) => path.endsWith('.ts') && existsSync(path))
}

/** For each file reachable from `entries`, the chain of files through which it is reached. */
function reachable(entries: string[]) {
  const via = new Map<string, string[]>(entries.map((entry) => [entry, [entry]]))
  for (const [file, chain] of via) for (const next of importsOf(file)) if (!via.has(next)) via.set(next, [...chain, next])
  return via
}

// The server's data (accounts, caches, settings) is read through dataDir(), which only the server's own process
// (server/process.ts) sets up. The main process asks the server through `server()` instead.
it('keeps the main process from loading anything that reads the data folder', () => {
  const entries = [join(root, 'main.ts'), ...readdirSync(join(root, 'desktop')).filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts')).map((name) => join(root, 'desktop', name))]
  const reading = join(root, 'server', 'platform.ts')
  const chains = [...reachable(entries)].filter(([file]) => importsOf(file).includes(reading)).map(([, chain]) => chain.map((file) => relative(root, file)).join(' → '))
  expect(chains).toEqual([])
})
