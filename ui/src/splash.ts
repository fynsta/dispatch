/**
 * The splash is drawn by index.html, so it shows from the window's first frame, before this code has loaded. It leaves
 * once the app has something to show, though not before its own intro has played out, so a quick start does not cut it short.
 */

// However long the first page of mail takes, the app shows by then, with a spinner of its own.
export const LONGEST = 3000

let hiding: Promise<void> | undefined

/** Once those of the element's animations that end have ended, or were cut short; the waiting light runs on for ever. */
function played(element: Element, subtree = false) {
  const finite = (element.getAnimations?.({ subtree }) ?? []).filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
  return Promise.allSettled(finite.map((a) => a.finished))
}

async function leave() {
  const splash = document.getElementById('splash')
  if (!splash) return
  await played(splash, true)
  splash.classList.add('leaving')
  await played(splash)
  splash.remove()
}

/** Takes the splash away, the app showing through it as it fades; later calls wait on the first. */
export function hideSplash() {
  hiding ??= leave()
  return hiding
}

setTimeout(hideSplash, Math.max(0, LONGEST - performance.now()))
