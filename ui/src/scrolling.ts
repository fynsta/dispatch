export type Scroll = 'scroll-down' | 'scroll-up' | 'page-down' | 'page-up' | 'scroll-start' | 'scroll-end'

const LINE = 40
const PAGE = 0.85

const TARGETS: Record<Scroll, (box: HTMLElement) => number> = {
  'scroll-down': (box) => box.scrollTop + LINE,
  'scroll-up': (box) => box.scrollTop - LINE,
  'page-down': (box) => box.scrollTop + PAGE * box.clientHeight,
  'page-up': (box) => box.scrollTop - PAGE * box.clientHeight,
  'scroll-start': () => 0,
  'scroll-end': (box) => box.scrollHeight,
}

export const isScroll = (id: string): id is Scroll => id in TARGETS

export const scrollBox = (box: HTMLElement, how: Scroll) => box.scrollTo({ top: TARGETS[how](box), behavior: 'smooth' })
