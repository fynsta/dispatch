import { describe, expect, it } from 'vitest'
import { placeBeside } from './beside'

const room = { left: 0, top: 0, right: 1000, bottom: 600 }
const card = { width: 300, height: 200 }

describe('placeBeside', () => {
  it('puts the card right of what it is about, level with it', () => {
    expect(placeBeside(room, { left: 100, top: 50, right: 200, bottom: 90 }, card)).toEqual({ left: 208, top: 50, side: 'right' })
  })

  it('puts it left where the right has no room', () => {
    expect(placeBeside(room, { left: 800, top: 50, right: 900, bottom: 90 }, card)).toEqual({ left: 492, top: 50, side: 'left' })
  })

  it('keeps it inside the room at the bottom', () => {
    expect(placeBeside(room, { left: 100, top: 550, right: 200, bottom: 590 }, card).top).toBe(392)
  })

  it('goes over the side with more room where neither side has enough', () => {
    expect(placeBeside({ ...room, right: 500 }, { left: 100, top: 0, right: 300, bottom: 40 }, card)).toEqual({ left: 192, top: 8, side: 'right' })
  })
})
