// Whether the server's and the Electron app's tests import only what is there, and use no name they don't define or
// import: modules that exist, names they export, and paths given to vi.mock and its kin that name a file. The tests are
// written without types, so tsc's other errors in them are left out (npm run typecheck runs this).
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

// Cannot find module; has no exported member (named, default, or declared but not exported); cannot find name (with or
// without a suggestion).
const MISSING = /error TS(2307|2305|2724|2614|2459|1192|2304|2552):/

let tsc = ''
try {
  execFileSync('npx', ['tsc', '-p', 'tsconfig.tests.json'], { encoding: 'utf8', stdio: 'pipe' })
} catch (error) {
  tsc = String(error.stdout)
}
const problems = tsc.split('\n').filter((line) => MISSING.test(line))

const tests = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '*.test.ts', '*.test.tsx', 'test/*.ts'], { encoding: 'utf8' }).split('\n').filter(Boolean)
for (const file of tests) {
  if (!existsSync(file)) continue
  for (const [, path] of readFileSync(file, 'utf8').matchAll(/\bvi\.(?:mock|doMock|unmock|doUnmock|importActual|importMock)\(\s*['"](\.[^'"]+)['"]/g)) {
    const at = join(dirname(file), path)
    if (![at, `${at}.ts`, `${at}.tsx`, at.replace(/\.js$/, '.ts')].some(existsSync)) problems.push(`${file}: vi.mock of ${path}, which is no file`)
  }
}

if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
