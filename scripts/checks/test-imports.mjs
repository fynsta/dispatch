import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { listed, resolve } from '../../tools/modules.mjs'

const MISSING = /error TS(2307|2305|2724|2614|2459|1192|2304|2552):/

let tsc = ''
try {
  execFileSync('npx', ['tsc', '-p', 'tsconfig.tests.json'], { encoding: 'utf8', stdio: 'pipe' })
} catch (error) {
  tsc = String(error.stdout)
}
const problems = tsc.split('\n').filter((line) => MISSING.test(line))

const known = new Set(listed('*.js', '*.mjs', '*.ts', '*.tsx'))
for (const file of listed('*.test.ts', '*.test.tsx', 'test/*.ts')) {
  for (const [, path] of readFileSync(file, 'utf8').matchAll(/\bvi\.(?:mock|doMock|unmock|doUnmock|importActual|importMock)\(\s*['"](\.[^'"]+)['"]/g))
    if (!resolve(file, path, known)) problems.push(`${file}: vi.mock of ${path}, which is no file`)
}

if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
