import { clamp } from '../../server/numbers.ts'
import { motionAllowed } from './appearance'

export type Scroll = 'scroll-down' | 'scroll-up' | 'page-down' | 'page-up' | 'scroll-start' | 'scroll-end'

const LINE = 40
const PAGE = 0.85
const GLIDE = 0.25

const TARGETS: Record<Scroll, (from: number, box: HTMLElement) => number> = {
  'scroll-down': (from) => from + LINE,
  'scroll-up': (from) => from - LINE,
  'page-down': (from, box) => from + PAGE * box.clientHeight,
  'page-up': (from, box) => from - PAGE * box.clientHeight,
  'scroll-start': () => 0,
  'scroll-end': (_, box) => box.scrollHeight,
}

type Glide = { target: number; setTo: number }
const glides = new WeakMap<HTMLElement, Glide>()

export const isScroll = (id: string): id is Scroll => id in TARGETS

export function scrollBox(box: HTMLElement, how: Scroll) {
  const going = glides.get(box)
  const target = clamp(TARGETS[how](going?.target ?? box.scrollTop, box), 0, box.scrollHeight - box.clientHeight)
  if (!motionAllowed()) return void (box.scrollTop = target)
  if (going) going.target = target
  else glide(box, { target, setTo: box.scrollTop })
}

function glide(box: HTMLElement, going: Glide) {
  const scrolledElsewhere = Math.abs(box.scrollTop - going.setTo) > 1
  const remaining = going.target - box.scrollTop
  if (scrolledElsewhere || Math.abs(remaining) < 1) {
    if (!scrolledElsewhere) box.scrollTop = going.target
    return void glides.delete(box)
  }
  box.scrollTop += Math.sign(remaining) * Math.max(1, Math.abs(remaining) * GLIDE)
  going.setTo = box.scrollTop
  glides.set(box, going)
  requestAnimationFrame(() => glide(box, going))
}
