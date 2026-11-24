// The checkout's code files and the file an import names, for imports.mjs and test-imports.mjs.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'

/** The files matching `patterns` that git keeps or would (new ones not ignored), and that are there. */
export const listed = (...patterns) =>
  execFileSync('git', ['ls-files', '-co', '--exclude-standard', ...patterns], { encoding: 'utf8' }).split('\n').filter((f) => f && existsSync(f))

/** The file among `known` that an import of `spec` in `from` names, or null for a package or none. */
export function resolve(from, spec, known) {
  if (!spec.startsWith('.')) return null
  const path = normalize(join(dirname(from), spec))
  const candidates = [path, `${path}.js`, `${path}.ts`, `${path}.tsx`, `${path}/index.js`, `${path}/index.ts`, path.replace(/\.js$/, '.ts'), path.replace(/\.js$/, '.tsx')]
  return candidates.find((c) => known.has(c)) ?? null
}
