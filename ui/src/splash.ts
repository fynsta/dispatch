/**
 * index.html draws the splash so it shows from the window's first frame, before this code loads. It leaves once the app
 * has something to show, but not before its intro animation finishes.
 */

// Upper bound on how long the splash stays: after this the app shows with its own spinner, however slow the first mail page is.
export const LONGEST = 3000

let hiding: Promise<void> | undefined

/** Resolves when the element's finite animations have finished or been cancelled; infinite ones (the waiting light) are ignored. */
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

/** Fades the splash out and removes it; later calls return the same promise. */
export function hideSplash() {
  hiding ??= leave()
  return hiding
}

setTimeout(hideSplash, Math.max(0, LONGEST - performance.now()))
