// The queue every copy-first area does its changes through (queue.js), with what waits kept in memory and a server
// that answers as each test has it.
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TRIES, callOffAnywhere, queue, resumeEvery, standIn, standIns, standsIn, waitingEverywhere, waitingTable } from './queue.ts'
import { stopAll } from './scheduler.ts'
import { reset as resetReach, wentDown } from './net/reach.ts'

const unreachable = () => Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })
const busy = () => Object.assign(new Error('Too many simultaneous connections'), { serverResponseCode: 'UNAVAILABLE' })

/** A queue over an array, whose server does `server(action)`; what it heard and did is kept. */
function make({ server = async () => 'ok', ...more } = {}) {
  let waiting = []
  let seq = 0
  const heard = { notices: [], done: [], refused: [], ended: [] }
  const q = queue({
    name: 'test',
    next: (line) => waiting.find((w) => w.line === line),
    lines: () => waiting.map((w) => w.line),
    drop: (id) => (waiting = waiting.filter((w) => w.id !== id)),
    apply: ({ action }) => server(action),
    did: ({ action }, result) => heard.done.push([action.what, result]),
    refuse: ({ action }, error) => heard.refused.push([action.what, error.message]),
    end: (line, { done, refused, stopped }) => heard.ended.push({ line, done: done.length, refused: refused.length, stopped: stopped?.why ?? null }),
    owner: (line) => `${line}@example.com`,
    describe: (action) => `Do ${action.what}`,
    notice: (text, alert) => heard.notices.push(alert ? [text, alert] : text),
    words: { down: '{owner} can’t be reached.', back: '{owner} is back.', refused: '{owner} would not do this: {refused}.', backRefused: '{owner} is back, but would not: {refused}.' },
    ...more,
  })
  const wait = (line, what) => waiting.push({ id: ++seq, line, action: { kind: 'test', what } })
  return { q, heard, wait, waiting: () => waiting }
}

let made
afterEach(() => (made?.q.reset(), resetReach()))

describe('a line', () => {
  it('does what waits in order, and what came while it ran after it', async () => {
    const order = []
    made = make({ server: async (action) => (order.push(action.what), action.what.toUpperCase()) })
    made.wait('a', 'one')
    made.wait('a', 'two')
    const run = made.q.start('a')
    made.wait('a', 'three')
    expect(made.q.start('a')).toBe(run)
    await made.q.settled()
    expect(order).toEqual(['one', 'two', 'three'])
    expect(made.heard.done).toEqual([['one', 'ONE'], ['two', 'TWO'], ['three', 'THREE']])
    expect(made.waiting()).toEqual([])
    expect(made.heard.notices).toEqual([])
  })

  it('keeps lines apart', async () => {
    made = make({ server: async (action) => {
      if (action.what === 'stuck') throw unreachable()
    } })
    made.wait('a', 'stuck')
    made.wait('a', 'after')
    made.wait('b', 'free')
    made.q.resume()
    await made.q.settled()
    expect(made.heard.done).toEqual([['free', undefined]])
    expect(made.waiting().map((w) => w.action.what)).toEqual(['stuck', 'after'])
    expect(made.q.held('a')).toBe(true)
    expect(made.q.held('b')).toBe(false)
  })

  it('says what is being done', async () => {
    let seen
    made = make({ server: async () => (seen = made.q.doing('a')) })
    made.wait('a', 'one')
    await made.q.start('a')
    expect(seen).toBe(1)
    expect(made.q.doing('a')).toBe(null)
  })
})

describe('a server that can’t be reached', () => {
  it('stops the line and says so once', async () => {
    let away = true
    made = make({ server: async () => {
      if (away) throw unreachable()
    } })
    made.wait('a', 'one')
    expect((await made.q.start('a')).stopped.why).toBe('down')
    made.wait('a', 'two')
    made.q.soon('a')
    await made.q.settled()
    expect(made.q.isDown('a')).toBe(true)
    expect(made.waiting()).toHaveLength(2)
    away = false
    await made.q.start('a')
    expect(made.heard.notices).toEqual(['a@example.com can’t be reached.', 'a@example.com is back.'])
    expect(made.q.isDown('a')).toBe(false)
  })

  it('asked for while its run stops, answers with that run', async () => {
    let asked = 0
    made = make({ server: async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      if (++asked === 1) throw unreachable()
    } })
    made.wait('a', 'one')
    const first = made.q.start('a')
    expect(made.q.start('a')).toBe(first)
    expect((await first).stopped.why).toBe('down')
    await made.q.settled()
    expect(asked).toBe(1)
    expect(made.waiting()).toHaveLength(1)
  })

  it('is tried again a little later by itself', async () => {
    vi.useFakeTimers()
    try {
      let away = true
      made = make({ server: async () => {
        if (away) throw unreachable()
      } })
      made.wait('a', 'one')
      await made.q.start('a')
      away = false
      await vi.advanceTimersByTimeAsync(30_000)
      await made.q.settled()
      expect(made.waiting()).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('waits as long as a server too busy asks', async () => {
    vi.useFakeTimers()
    try {
      let asked = 0
      made = make({ server: async () => {
        if (!asked++) throw Object.assign(new Error('Too many requests.'), { status: 429, wait: 90_000 })
      } })
      made.wait('a', 'one')
      await made.q.start('a')
      expect(made.heard.refused).toEqual([])
      await vi.advanceTimersByTimeAsync(30_000)
      expect(asked).toBe(1)
      await vi.advanceTimersByTimeAsync(60_000)
      await made.q.settled()
      expect(made.waiting()).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('isn’t tried again once the server closes', async () => {
    vi.useFakeTimers()
    try {
      let asked = 0
      made = make({ server: async () => {
        asked++
        throw unreachable()
      } })
      made.wait('a', 'one')
      await made.q.start('a')
      stopAll()
      await vi.advanceTimersByTimeAsync(30_000)
      expect(asked).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('waits for one held back and goes by itself once it may', async () => {
    vi.useFakeTimers()
    try {
      const order = []
      made = make({ server: async (action) => order.push(action.what), heldUntil: ({ action }) => action.until })
      made.wait('a', 'held')
      made.waiting()[0].action.until = Date.now() + 5_000
      made.wait('a', 'behind')
      await made.q.start('a')
      expect(order).toEqual([])
      await vi.advanceTimersByTimeAsync(5_000)
      await made.q.settled()
      expect(order).toEqual(['held', 'behind'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('found so before the first, stops it in `begin`', async () => {
    made = make({ begin: async () => {
      throw unreachable()
    } })
    made.wait('a', 'one')
    const { stopped } = await made.q.start('a')
    expect(stopped.why).toBe('down')
    expect(made.heard.ended).toEqual([{ line: 'a', done: 0, refused: 0, stopped: 'down' }])
  })

  it('says nothing of an account whose mail already said it can’t be reached', async () => {
    let away = true
    made = make({ accountOf: (line) => line, server: async () => {
      if (away) throw unreachable()
    } })
    wentDown('a')
    made.wait('a', 'one')
    made.wait('b', 'two')
    await made.q.start('a')
    await made.q.start('b')
    away = false
    await made.q.start('a')
    await made.q.start('b')
    expect(made.heard.notices).toEqual(['b@example.com can’t be reached.', 'b@example.com is back.'])
  })

  it('says nothing of a server missed while the Mac slept', async () => {
    vi.useFakeTimers()
    try {
      let asked = 0
      made = make({ server: async () => {
        if (asked++) return
        vi.setSystemTime(Date.now() + 15 * 60_000)
        throw unreachable()
      } })
      made.wait('a', 'one')
      await made.q.start('a')
      expect(made.q.isDown('a')).toBe(false)
      await vi.advanceTimersByTimeAsync(30_000)
      await made.q.settled()
      expect(made.waiting()).toEqual([])
      expect(made.heard.notices).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('goes again at once with every other area’s when asked to', async () => {
    let away = true
    const server = async () => {
      if (away) throw unreachable()
    }
    made = make({ server })
    const other = make({ server })
    made.wait('a', 'one')
    other.wait('b', 'two')
    await made.q.start('a')
    await other.q.start('b')
    away = false
    resumeEvery()
    await made.q.settled()
    await other.q.settled()
    expect([...made.waiting(), ...other.waiting()]).toEqual([])
    other.q.reset()
  })

  it('lists what waits with every area’s, and calls one off quietly', async () => {
    const calledOff = []
    made = make({
      server: async () => {
        throw unreachable()
      },
      listed: () => made.waiting().map(({ line, ...entry }) => ({ line, entry })),
      callOff: (entry) => calledOff.push(entry.action.what),
    })
    made.wait('a', 'one')
    made.wait('a', 'two')
    await made.q.start('a')
    const listed = waitingEverywhere().filter((w) => w.id.startsWith('test:'))
    expect(listed).toEqual([
      { id: 'test:1', line: 'a', place: 'a@example.com', what: 'Do one' },
      { id: 'test:2', line: 'a', place: 'a@example.com', what: 'Do two' },
    ])
    made.heard.notices.length = 0
    expect(await callOffAnywhere('test:2')).toBe(true)
    expect(calledOff).toEqual(['two'])
    expect(made.waiting().map((w) => w.action.what)).toEqual(['one'])
    expect(made.heard.notices).toEqual([])
    expect(await callOffAnywhere('test:9')).toBe(false)
  })

  it('names no one where `owner` says nothing', async () => {
    made = make({ owner: () => null, server: async () => {
      throw unreachable()
    } })
    made.wait('a', 'one')
    await made.q.start('a')
    expect(made.heard.notices).toEqual([])
  })
})

describe('a refusal', () => {
  it('is dropped, put back and said once for the run', async () => {
    made = make({ server: async (action) => {
      if (action.what !== 'fine') throw new Error(`no ${action.what}`)
    } })
    made.wait('a', 'one')
    made.wait('a', 'fine')
    made.wait('a', 'two')
    await made.q.start('a')
    expect(made.heard.refused).toEqual([['one', 'no one'], ['two', 'no two']])
    expect(made.heard.done).toEqual([['fine', undefined]])
    expect(made.heard.notices).toEqual([['a@example.com would not do this: Do one (no one); Do two (no two).', true]])
    expect(made.waiting()).toEqual([])
  })

  it('still waits while it is put back', async () => {
    const waitingThen = []
    made = make({ server: async () => {
      throw new Error('no')
    }, refuse: ({ id }) => waitingThen.push(made.waiting().some((w) => w.id === id)) })
    made.wait('a', 'one')
    made.wait('a', 'two')
    await made.q.start('a')
    expect(waitingThen).toEqual([true, true])
    expect(made.waiting()).toEqual([])
  })

  it('is dropped though putting it back fails', async () => {
    const asked = []
    made = make({ server: async (action) => {
      asked.push(action.what)
      throw new Error('no')
    }, refuse: () => {
      throw new Error('could not put it back')
    } })
    made.wait('a', 'one')
    made.wait('a', 'two')
    await made.q.start('a').catch(() => {})
    await made.q.settled()
    expect(asked).toEqual(['one', 'two'])
    expect(made.waiting()).toEqual([])
  })

  it('is said as `backRefused` once the line is back', async () => {
    let away = true
    made = make({ server: async () => {
      if (away) throw unreachable()
      throw new Error('gone')
    } })
    made.wait('a', 'one')
    await made.q.start('a')
    away = false
    await made.q.start('a')
    expect(made.heard.notices.at(-1)).toEqual(['a@example.com is back, but would not: Do one (gone).', true])
  })

  it('of a server that can’t do it just now is asked again', async () => {
    let asked = 0
    made = make({ server: async () => {
      asked++
      throw busy()
    } })
    made.wait('a', 'one')
    for (let i = 1; i < TRIES; i++) expect((await made.q.start('a')).stopped.why).toBe('passing')
    expect(made.heard.refused).toEqual([])
    expect(made.heard.notices).toEqual([])
    await made.q.start('a')
    expect(asked).toBe(TRIES)
    expect(made.heard.refused).toEqual([['one', 'Too many simultaneous connections']])
  })

  it('of a server that can’t sign in just now is tried again later', async () => {
    vi.useFakeTimers()
    try {
      let busyNow = true
      made = make({ begin: async () => {
        if (busyNow) throw busy()
      } })
      made.wait('a', 'one')
      expect((await made.q.start('a')).stopped.why).toBe('passing')
      expect(made.heard.ended).toEqual([{ line: 'a', done: 0, refused: 0, stopped: 'passing' }])
      busyNow = false
      await vi.advanceTimersByTimeAsync(30_000)
      await made.q.settled()
      expect(made.heard.done).toEqual([['one', 'ok']])
      expect(made.heard.notices).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('stand-ins', () => {
  it('are told apart, and name what was made in their place', () => {
    const id = standIn()
    expect(standsIn(id)).toBe(true)
    expect(standsIn('abc')).toBe(false)
    const ids = standIns()
    ids.renamed(id, 'made')
    expect(ids.current(id)).toBe('made')
    expect(ids.current('other')).toBe('other')
    ids.forget()
    expect(ids.current(id)).toBe(id)
  })
})
