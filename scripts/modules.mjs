import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path/posix'

export const listed = (...patterns) =>
  execFileSync('git', ['ls-files', '-co', '--exclude-standard', ...patterns], { encoding: 'utf8' }).split('\n').filter((f) => f && existsSync(f))

export function resolve(from, spec, known) {
  if (!spec.startsWith('.')) return null
  const path = normalize(join(dirname(from), spec))
  const candidates = [path, `${path}.js`, `${path}.ts`, `${path}.tsx`, `${path}/index.js`, `${path}/index.ts`, path.replace(/\.js$/, '.ts'), path.replace(/\.js$/, '.tsx')]
  return candidates.find((c) => known.has(c)) ?? null
}
