import { readFileSync } from 'node:fs'
import { parseAst } from 'rolldown/parseAst'
import { lineOf, nodes } from '../../tools/ast.mjs'
import { listed } from '../../tools/modules.mjs'

const TIMER = /^set(Timeout|Interval)$/

const namesOtherThings = (node) => (node.type === 'MemberExpression' && !node.computed && node.object.name !== 'globalThis' ? node.property : node.type === 'Property' && !node.computed ? node.key : null)

export function timersOutsideScheduler(source) {
  const all = [...nodes(parseAst(source, { lang: 'ts' }))]
  const otherThings = new Set(all.map(namesOtherThings))
  return all.filter((node) => node.type === 'Identifier' && TIMER.test(node.name) && !otherThings.has(node)).map((node) => lineOf(source, node))
}

if (import.meta.main) {
  const problems = listed('server/*.ts')
    .filter((file) => !/\.test\.ts$|\.d\.ts$/.test(file) && file !== 'server/scheduler.ts')
    .flatMap((file) => timersOutsideScheduler(readFileSync(file, 'utf8')).map((line) => `${file}:${line}: start timers with \`every\` or \`after\` from server/scheduler.ts, which stops them all on quitting`))
  if (problems.length) {
    console.error(problems.join('\n'))
    process.exit(1)
  }
}
