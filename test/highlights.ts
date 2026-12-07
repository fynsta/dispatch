import { vi } from 'vitest'

export function highlights(view: Window = window) {
  const marked = new Map<string, Set<Range>>()
  const own = (view as Window & { CSS?: typeof CSS }).CSS
  const css = { ...own, escape: own?.escape ?? ((s: string) => s), highlights: marked }
  if (view === window) vi.stubGlobal('CSS', css)
  else Object.assign(view, { CSS: css })
  Object.assign(view, {
    Highlight: class extends Set<Range> {
      constructor(...ranges: Range[]) {
        super(ranges)
      }
    },
  })
  return (name: string) => [...(marked.get(name) ?? [])].map((r) => r.toString())
}
