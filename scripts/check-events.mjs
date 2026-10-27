// npm run typecheck: every event the server and the app send the windows is one of server/events.d.ts's. The server's
// JavaScript isn't type-checked as a whole; this checks it, from main.js and server/index.js on, and reports only an
// event that doesn't fit where it is sent (a field renamed, an event the window doesn't know) and the types not found.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const tsc = join(createRequire(import.meta.url).resolve('typescript/package.json'), '..', 'bin', 'tsc')
// What sends an event: the senders events.d.ts types, under the names the server and the app give them.
const SENDS = /(?<![.\w])(broadcast|tell|toWindow|emit|show)\(|\b(server\??|hooks)\.(broadcast|tell|toWindow|changed)\(/
// What tsc says of a value that doesn't fit its type: not assignable, a field it doesn't have or lacks, no overload.
const MISFITS = new Set(['TS2322', 'TS2345', 'TS2353', 'TS2561', 'TS2741', 'TS2769', 'TS2820'])
// An import that didn't resolve, as one of the events' types would be.
const UNFOUND = new Set(['TS2307', 'TS2792', 'TS2834'])

const flags = ['--allowJs', '--checkJs', '--noEmit', '--pretty', 'false', '--target', 'es2023', '--module', 'nodenext', '--skipLibCheck', '--maxNodeModuleJsDepth', '0', '--types', 'node']
const { stdout, status, error } = spawnSync(process.execPath, [tsc, ...flags, 'main.js', 'server/index.js', 'server/standalone.js'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
if (error || status === null) throw error ?? new Error('tsc stopped')

// Where in each file what is sent stands: between the brackets of each call that sends an event, as [from, to] in the
// file's text, and where each line starts in it.
const sending = new Map()
function sends(file) {
  if (sending.has(file)) return sending.get(file)
  const text = readFileSync(join(root, file), 'utf8')
  const starts = [0, ...[...text.matchAll(/\n/g)].map((m) => m.index + 1)]
  const spans = [...text.matchAll(new RegExp(SENDS, 'g'))].map((m) => {
    const from = m.index + m[0].length
    let to = from
    for (let open = 1; open && to < text.length; to++) open += text[to] === '(' ? 1 : text[to] === ')' ? -1 : 0
    return [from, to]
  })
  sending.set(file, { starts, spans })
  return sending.get(file)
}
const sent = (file, line, column) => {
  const { starts, spans } = sends(file)
  const at = starts[line - 1] + column - 1
  return spans.some(([from, to]) => at >= from && at < to)
}

// Each error is a line that names its place, and the lines indented under it say more.
const errors = stdout.split(/\n(?=\S)/).filter((e) => e.trim())
const found = errors.filter((e) => {
  const [, file, line, column, code] = e.match(/^(\S+)\((\d+),(\d+)\): error (TS\d+):/) ?? []
  if (!file) throw new Error(`tsc said what this doesn't read:\n${e}`)
  if (file.startsWith('node_modules/')) return false
  return UNFOUND.has(code) || (MISFITS.has(code) && sent(file, Number(line), Number(column)))
})
for (const e of found) console.error(e)
process.exit(found.length ? 1 : 0)
