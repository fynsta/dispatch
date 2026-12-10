import { describe, expect, it } from 'vitest'
import { timersOutsideScheduler } from './timers.mjs'

describe('timers outside the scheduler', () => {
  it('finds one called, read from globalThis or handed on', () => {
    expect(timersOutsideScheduler('setTimeout(run, 0)\nglobalThis.setInterval(run, 9)\npromisify(setTimeout)')).toEqual([1, 2, 3])
  })

  it('passes a method of that name and an object key', () => {
    expect(timersOutsideScheduler('socket.setTimeout(9, close)\nconst o = { setTimeout: 1 }\nafter(0, run)')).toEqual([])
  })
})
