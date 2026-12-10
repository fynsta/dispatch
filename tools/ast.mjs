export function* nodes(node) {
  if (!node || typeof node.type !== 'string') return
  yield node
  for (const value of Object.values(node))
    if (Array.isArray(value)) for (const child of value) yield* nodes(child)
    else if (value && typeof value === 'object') yield* nodes(value)
}

export const lineOf = (source, node) => source.slice(0, node.start).split('\n').length
