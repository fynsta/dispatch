import { clamp } from '../../../server/numbers.ts'

export type Box = { left: number; top: number; right: number; bottom: number }

export type Beside = { left: number; top: number; side: 'right' | 'left' }

const GAP = 8

export function placeBeside(room: Box, anchor: Box | null, card: { width: number; height: number }): Beside {
  const atRightEdge = room.right - room.left - card.width - GAP
  if (!anchor) return { left: atRightEdge, top: GAP, side: 'left' }
  const top = clamp(anchor.top - room.top, GAP, Math.max(GAP, room.bottom - room.top - card.height - GAP))
  const fitsRight = anchor.right + GAP + card.width <= room.right - GAP
  const fitsLeft = anchor.left - GAP - card.width >= room.left + GAP
  if (fitsRight) return { left: anchor.right + GAP - room.left, top, side: 'right' }
  if (fitsLeft) return { left: anchor.left - GAP - card.width - room.left, top, side: 'left' }
  return room.right - anchor.right >= anchor.left - room.left ? { left: atRightEdge, top, side: 'right' } : { left: GAP, top, side: 'left' }
}
