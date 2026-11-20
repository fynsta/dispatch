import { describe, expect, it } from 'vitest'
import { fromGraph, odataText, toGraph } from './graph.ts'

describe('Graph times', () => {
  it('reads a UTC time as an instant and writes one back', () => {
    expect(fromGraph({ dateTime: '2026-10-22T08:00:00.0000000' })).toBe('2026-10-22T08:00:00.000Z')
    expect(fromGraph(undefined)).toBeNull()
    expect(toGraph('2026-10-22T08:00:00.000Z')).toEqual({ dateTime: '2026-10-22T08:00:00.000', timeZone: 'UTC' })
  })
})

describe('odataText', () => {
  it('quotes a value, doubling its own quotes', () => {
    expect(odataText("o'neil@example.com")).toBe("'o''neil@example.com'")
  })
})
