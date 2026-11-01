// node scripts/frozen-reads.mjs: where server code may change what it read of the app data's JSON files in place, which
// files.js freezes. It finds `const x = reader()` for every function that returns readData(…), and then `x.y = `, `x[y] = `,
// `x.push(` and the like on it, or on `x.y`. A lead for reading, not a proof: check each one it prints.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const files = execFileSync('git', ['ls-files', 'server/*.js', 'server/**/*.js'], { encoding: 'utf8' })
  .trim()
  .split('\n')
  .filter((f) => !f.includes('.test.'))
const sources = Object.fromEntries(files.map((f) => [f, readFileSync(f, 'utf8')]))

// The readers: functions that call readData within their first lines, and so on for those that call one of them.
const readers = new Set(['readData'])
const calls = (text) => [...readers].some((r) => new RegExp(`\\b${r}\\(`).test(text))
for (let grew = true; grew; ) {
  grew = false
  for (const src of Object.values(sources)) {
    const lines = src.split('\n')
    lines.forEach((line, i) => {
      const m = line.match(/^(?:export\s+)?(?:const\s+(\w+)\s*=\s*(?:async\s*)?\(|(?:async\s+)?function\s+(\w+)\s*\()/)
      const name = m?.[1] ?? m?.[2]
      if (!name || readers.has(name) || /^save|^write|^update|^remove|^add/.test(name)) return
      if (calls(lines.slice(i, i + 3).join('\n'))) readers.add(name), (grew = true)
    })
  }
}
readers.delete('readData')

const mutators = /\.(push|pop|shift|unshift|splice|sort|reverse|fill|copyWithin|set|delete|clear)\(/
for (const [file, src] of Object.entries(sources)) {
  const lines = src.split('\n')
  const changes = (name) =>
    new RegExp(`(^|[^\\w.])${name}(\\.\\w+|\\[[^\\]]+\\])*(\\.\\w+\\s*=[^=>]|\\[[^\\]]+\\]\\s*=[^=>]|${mutators.source})|delete\\s+${name}[.[]`)
  // const x = reader(), and const { a, b: c } = reader()
  for (const m of src.matchAll(/(?:const|let)\s+(\w+|\{[^}]*\})\s*=\s*(?:\w+\.)?(\w+)\(\)/g)) {
    if (!readers.has(m[2])) continue
    const names = m[1].startsWith('{') ? m[1].slice(1, -1).split(',').map((n) => n.split(':').at(-1).split('=')[0].trim()).filter((n) => /^\w+$/.test(n)) : [m[1]]
    const start = src.slice(0, m.index).split('\n').length
    for (const name of names)
      for (let i = start - 1; i < Math.min(lines.length, start + 40); i++)
        if (changes(name).test(lines[i])) console.log(`${file}:${i + 1}  ${name} from ${m[2]}()  →  ${lines[i].trim().slice(0, 120)}`)
  }
  // reader().x.push(…), reader().x = …
  for (const reader of readers)
    lines.forEach((line, i) => {
      if (changes(`${reader}\\(\\)`).test(line)) console.log(`${file}:${i + 1}  ${reader}()  →  ${line.trim().slice(0, 120)}`)
    })
}
