import { describe, expect, it } from 'vitest'
import { implicitReturns } from './effects.mjs'

describe('effects that return their expression', () => {
  it('finds one returning what a call answers', () => {
    expect(implicitReturns('useEffect(() => el.scrollIntoView(), [])\nReact.useLayoutEffect(() => setOpen(true))')).toEqual([1, 2])
  })

  it('passes one with a body, a void, a cleanup or a function by name', () => {
    const fine = ['useEffect(() => { run() }, [])', 'useEffect(() => void run(), [])', 'useEffect(() => () => stop(), [])', 'useEffect(() => (start(), () => stop()), [])', 'useEffect(focusBack, [])', 'useMemo(() => run(), [])']
    expect(implicitReturns(fine.join('\n'))).toEqual([])
  })
})
