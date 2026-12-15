import { SECOND_MS } from '../../server/text/dates.ts'
export const SPLASH_LONGEST_STAY = 3 * SECOND_MS

let hiding: Promise<void> | undefined

function played(element: Element, subtree = false) {
  const finite = (element.getAnimations?.({ subtree }) ?? []).filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
  return Promise.allSettled(finite.map((animation) => animation.finished))
}

async function leave() {
  const splash = document.getElementById('splash')
  if (!splash) return
  await played(splash, true)
  splash.classList.add('leaving')
  await played(splash)
  splash.remove()
}

export function hideSplash() {
  hiding ??= leave()
  return hiding
}

setTimeout(hideSplash, Math.max(0, SPLASH_LONGEST_STAY -performance.now()))
