// npm run typecheck: what the server says to the windows is what server/events.d.ts and server/api/ say it is. The
// server's JavaScript isn't type-checked as a whole; this checks it, from main.js and server/index.js on, and reports only
// what doesn't fit those types: an event sent, a route's path, what a route reads of its body or query and what it
// answers, and the types not found.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const tsc = join(createRequire(import.meta.url).resolve('typescript/package.json'), '..', 'bin', 'tsc')
// What tsc says of a value that doesn't fit its type: not assignable, a field it doesn't have or lacks, no overload.
const MISFITS = new Set(['TS2322', 'TS2345', 'TS2353', 'TS2561', 'TS2741', 'TS2769', 'TS2820'])
// What it says of a field read that the type doesn't have.
const UNKNOWN = new Set(['TS2339', 'TS2551'])
// An import that didn't resolve, as one of the types would be.
const UNFOUND = new Set(['TS2307', 'TS2792', 'TS2834'])
// Where in the code each is looked for: between the brackets of a call that sends an event (by the senders' names in the
// server and the app), answers a route or writes a line of one that answers lines (`say`, as linesOf's writer is
// called), or that hands the routes or the server what they work with (an area's routes their context, startServer the
// app's abilities); a route's path; what is read of a request's body, query or path.
const PLACES = [
  { codes: MISFITS, find: /(?<![.\w])(broadcast|tell|toWindow|emit|show|say|\w+Routes|startServer)\(|\b(server\??|hooks)\.(broadcast|tell|toWindow|changed)\(|\bres\.json\(/g, span: 'brackets' },
  { codes: MISFITS, find: /(?<![.\w])app\.(get|post|put|patch|delete)\('[^']*'/g, span: 'path' },
  { codes: UNKNOWN, find: /\{[^{}]*\}\s*=\s*req\.(body|query|params)\b|\breq\.(body|query|params)(\??\.\w+)+/g, span: 'match' },
]

const flags = ['--ignoreConfig', '--allowJs','--checkJs', '--noEmit', '--pretty', 'false', '--target', 'es2023', '--module', 'nodenext', '--skipLibCheck', '--maxNodeModuleJsDepth', '0', '--types', 'node']
const { stdout, status, error } = spawnSync(process.execPath, [tsc, ...flags, 'main.js', 'server/index.js', 'server/standalone.js'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
if (error || status === null) throw error ?? new Error('tsc stopped')

// Each file's places, as [from, to] in its text with the codes reported there, and where each line starts in it.
const placed = new Map()
function places(file) {
  if (placed.has(file)) return placed.get(file)
  const text = readFileSync(join(root, file), 'utf8')
  const starts = [0, ...[...text.matchAll(/\n/g)].map((m) => m.index + 1)]
  const spans = PLACES.flatMap(({ codes, find, span }) =>
    [...text.matchAll(find)].map((m) => {
      if (span === 'path') return [m.index + m[0].indexOf("'"), m.index + m[0].length, codes]
      if (span === 'match') return [m.index, m.index + m[0].length, codes]
      // From the call's opening bracket until it closes.
      let to = m.index + m[0].length
      for (let open = 1; open && to < text.length; to++) open += text[to] === '(' ? 1 : text[to] === ')' ? -1 : 0
      return [m.index + m[0].length, to, codes]
    }),
  )
  placed.set(file, { text, starts, spans })
  return placed.get(file)
}
// Within a call's brackets, only what is said of what it is given, not of the calls inside it, in brackets of their own.
const outermost = (text, from, at) => {
  let depth = 0
  for (let i = from; i < at; i++) depth += text[i] === '(' ? 1 : text[i] === ')' ? -1 : 0
  return depth === 0
}
const reported = (file, line, column, code) => {
  const { text, starts, spans } = places(file)
  const at = starts[line - 1] + column - 1
  return spans.some(([from, to, codes]) => codes.has(code) && at >= from && at < to && outermost(text, from, at))
}

// Each error is a line that names its place, and the lines indented under it say more.
const errors = stdout.split(/\n(?=\S)/).filter((e) => e.trim())
const found = errors.filter((e) => {
  const [, file, line, column, code] = e.match(/^(\S+)\((\d+),(\d+)\): error (TS\d+):/) ?? []
  if (!file) throw new Error(`tsc said what this doesn't read:\n${e}`)
  if (file.startsWith('node_modules/')) return false
  return UNFOUND.has(code) || reported(file, Number(line), Number(column), code)
})
for (const e of found) console.error(e)
process.exit(found.length ? 1 : 0)
