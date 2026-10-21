import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** The module as the page loads it, under the splash index.html draws. */
async function load() {
  vi.resetModules()
  return import('./splash')
}

/** An animation as the browser reports it, finished once `end` is called; with no end time it runs for ever. */
function animation(endTime = 500) {
  let end = () => {}
  const finished = new Promise<void>((resolve) => (end = resolve))
  return { effect: { getComputedTiming: () => ({ endTime }) }, finished, end: () => end() }
}

let splash: HTMLElement
const leaving = () => splash.classList.contains('leaving')

beforeEach(() => {
  splash = document.createElement('div')
  splash.id = 'splash'
  document.body.append(splash)
})

afterEach(() => {
  splash.remove()
  vi.restoreAllMocks()
})

describe('hideSplash', () => {
  it('lets the intro play out, then fades the splash and takes it away', async () => {
    const intro = animation()
    const waitingLight = animation(Infinity)
    const fade = animation()
    // Its parts' animations are the intro; once it is leaving, its own is the fade.
    splash.getAnimations = (options) => (options?.subtree ? [intro, waitingLight] : [fade]) as unknown as Animation[]
    const { hideSplash } = await load()

    const hidden = hideSplash()
    await Promise.resolve()
    expect(leaving()).toBe(false)
    intro.end()
    await vi.waitFor(() => expect(leaving()).toBe(true))
    expect(splash.isConnected).toBe(true)
    fade.end()
    await hidden
    expect(splash.isConnected).toBe(false)
  })

  it('leaves once however often the app calls for it', async () => {
    const { hideSplash } = await load()
    const hidden = hideSplash()
    expect(hideSplash()).toBe(hidden)
    await hidden
    expect(splash.isConnected).toBe(false)
  })

  it('leaves by itself when the first page of mail takes too long', async () => {
    vi.useFakeTimers()
    vi.spyOn(performance, 'now').mockReturnValue(200)
    const { LONGEST } = await load()
    await vi.advanceTimersByTimeAsync(LONGEST - 201)
    expect(splash.isConnected).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(splash.isConnected).toBe(false)
  })
})
