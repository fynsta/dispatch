// How the code's modules import each other, for reviewing its architecture (tests and .d.ts files left out):
//   node scripts/imports.mjs                  the modules most imported and importing most, the import cycles, and how
//                                             often each of the server's areas imports another
//   node scripts/imports.mjs cycles           the cycles alone; exits 1 when there are any
//   node scripts/imports.mjs users <module>   which modules import each of <module>'s names (server/settings.ts)
//   node scripts/imports.mjs window [list]    exits 1 when a server module the window bundles (what ui/src imports,
//                                             and what those import) imports Node's or Electron's; `list` lists them
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'

const [command = 'graph', target] = process.argv.slice(2)

const tracked = (...patterns) => execFileSync('git', ['ls-files', ...patterns], { encoding: 'utf8' }).trim().split('\n').filter(Boolean)
const all = tracked('*.js', '*.mjs', '*.ts', '*.tsx').filter((f) => existsSync(f))
const code = all.filter((f) => /^(server|ui\/src|desktop)\/|^main\.ts$/.test(f) && !/\.test\.|\.d\.ts$/.test(f))
const known = new Set(all)

/** The file an import of `spec` in `from` names, or null for a package. */
function resolve(from, spec) {
  if (!spec.startsWith('.')) return null
  const path = normalize(join(dirname(from), spec))
  const candidates = [path, `${path}.js`, `${path}.ts`, `${path}.tsx`, `${path}/index.js`, `${path}/index.ts`, path.replace(/\.js$/, '.ts'), path.replace(/\.js$/, '.tsx')]
  return candidates.find((c) => known.has(c)) ?? null
}

// A dynamic import() is one at run time; `import('./x.ts').Name` is a type, which leaves no cycle.
const IMPORTS = /(?:import|export)\s+(type\s+)?(?:(\{[^}]*\})|\*\s+as\s+\w+|\w+(?:\s*,\s*\{[^}]*\})?)\s+from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)(?!\.(?!then\b)\w)|^import\s+['"]([^'"]+)['"]/gm

/** What `file` names in its imports at run time: type-only imports leave no cycle. */
const namedIn = (file) => [...new Set([...readFileSync(file, 'utf8').matchAll(IMPORTS)].filter((m) => !m[1]).map((m) => m[3] ?? m[4] ?? m[5]))]

const importsOf = (file) => namedIn(file).map((spec) => resolve(file, spec)).filter(Boolean)

function graph() {
  return Object.fromEntries(code.map((f) => [f, importsOf(f).filter((d) => code.includes(d))]))
}

/** Tarjan's strongly connected components of more than one module: each a set of modules that import each other. */
function cycles(g) {
  let index = 0
  const stack = [], on = new Set(), order = {}, low = {}, found = []
  const visit = (v) => {
    order[v] = low[v] = index++
    stack.push(v), on.add(v)
    for (const w of g[v]) {
      if (!(w in order)) visit(w), (low[v] = Math.min(low[v], low[w]))
      else if (on.has(w)) low[v] = Math.min(low[v], order[w])
    }
    if (low[v] !== order[v]) return
    const component = []
    let w
    do (w = stack.pop()), on.delete(w), component.push(w)
    while (w !== v)
    if (component.length > 1) found.push(component.sort())
  }
  for (const v of Object.keys(g)) if (!(v in order)) visit(v)
  return found.sort((a, b) => b.length - a.length)
}

if (command === 'cycles') {
  const found = cycles(graph())
  for (const c of found) console.log(`${c.length}  ${c.join(' ')}`)
  process.exit(found.length ? 1 : 0)
} else if (command === 'users') {
  if (!target) throw new Error('Which module? node scripts/imports.mjs users server/settings.ts')
  // No prototype: a module may export `valueOf` or `constructor`.
  const users = Object.create(null)
  for (const file of all) {
    for (const m of readFileSync(file, 'utf8').matchAll(/(?:import|export)\s+(?:type\s+)?\{([^}]*)\}\s+from\s+['"]([^'"]+)['"]/g)) {
      if (resolve(file, m[2]) !== target) continue
      for (const name of m[1].split(',').map((n) => n.trim().split(/\s+as\s+/)[0].replace(/^type\s+/, '')).filter(Boolean)) (users[name] ??= []).push(file)
    }
    for (const m of readFileSync(file, 'utf8').matchAll(/import\s+\*\s+as\s+(\w+)\s+from\s+['"]([^'"]+)['"]/g))
      if (resolve(file, m[2]) === target) (users[`* as ${m[1]}`] ??= []).push(file)
  }
  for (const [name, files] of Object.entries(users).sort()) console.log(`${name.padEnd(24)} ${files.join(' ')}`)
} else if (command === 'window') {
  const g = graph()
  const bundled = new Set()
  const take = (file) => bundled.has(file) || (bundled.add(file), g[file].forEach(take))
  for (const file of code) if (file.startsWith('ui/src/')) g[file].filter((d) => d.startsWith('server/')).forEach(take)
  // The window's typecheck knows Node's types too (its test tools bring them), so it lets these through.
  const ofNode = [...bundled].flatMap((file) => namedIn(file).filter((spec) => /^node:|^electron$/.test(spec)).map((spec) => `${file} imports ${spec}, which the window has not`))
  if (ofNode.length) console.error(ofNode.join('\n'))
  else if (target === 'list') console.log([...bundled].sort().join('\n'))
  process.exit(ofNode.length ? 1 : 0)
} else {
  const g = graph()
  const into = {}
  for (const deps of Object.values(g)) for (const d of deps) into[d] = (into[d] ?? 0) + 1
  const top = (entries) => entries.sort((a, b) => b[1] - a[1]).slice(0, 15).map(([f, n]) => `  ${String(n).padStart(4)}  ${f}`).join('\n')
  console.log(`Imported by the most modules:\n${top(Object.entries(into))}\n`)
  console.log(`Importing the most modules:\n${top(Object.entries(g).map(([f, d]) => [f, d.length]))}\n`)
  console.log('Import cycles:')
  for (const c of cycles(g)) console.log(`  ${c.length}  ${c.join(' ')}`)
  const area = (f) => (f.startsWith('server/') ? (f.split('/').length > 2 ? f.split('/')[1] : '(top)') : null)
  const across = {}
  for (const [f, deps] of Object.entries(g))
    for (const d of deps) {
      const [a, b] = [area(f), area(d)]
      if (a && b && a !== b && b !== '(top)') across[`${a} → ${b}`] = (across[`${a} → ${b}`] ?? 0) + 1
    }
  console.log(`\nThe server's areas importing each other:\n${Object.entries(across).sort((a, b) => b[1] - a[1]).map(([k, n]) => `  ${String(n).padStart(4)}  ${k}`).join('\n')}`)
}
