import { readFileSync } from 'node:fs'
import { parseAst } from 'rolldown/parseAst'
import { listed } from './modules.mjs'

const EFFECT = /^use(Layout|Insertion)?Effect$/

const calleeName = (callee) => (callee.type === 'Identifier' ? callee.name : callee.type === 'MemberExpression' ? callee.property.name : '')

const isFunction = (node) => node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression'

const returnsCleanupOrNothing = (body) =>
  body.type === 'BlockStatement' ||
  isFunction(body) ||
  (body.type === 'UnaryExpression' && body.operator === 'void') ||
  (body.type === 'SequenceExpression' && isFunction(body.expressions.at(-1)))

function* nodes(node) {
  if (!node || typeof node.type !== 'string') return
  yield node
  for (const value of Object.values(node))
    if (Array.isArray(value)) for (const child of value) yield* nodes(child)
    else if (value && typeof value === 'object') yield* nodes(value)
}

export function implicitReturns(source, lang = 'tsx') {
  const found = []
  for (const node of nodes(parseAst(source, { lang })))
    if (node.type === 'CallExpression' && EFFECT.test(calleeName(node.callee))) {
      const effect = node.arguments[0]
      if (effect?.type === 'ArrowFunctionExpression' && !returnsCleanupOrNothing(effect.body)) found.push(source.slice(0, effect.start).split('\n').length)
    }
  return found
}

if (import.meta.main) {
  const problems = listed('ui/src/*.ts', 'ui/src/*.tsx')
    .filter((file) => !/\.test\.tsx?$/.test(file))
    .flatMap((file) => implicitReturns(readFileSync(file, 'utf8'), file.endsWith('.tsx') ? 'tsx' : 'ts').map((line) => `${file}:${line}: an effect returns its expression, which React calls as its cleanup; write \`void\` before it`))
  if (problems.length) {
    console.error(problems.join('\n'))
    process.exit(1)
  }
}
