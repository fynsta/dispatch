import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { playersIn, VideoPlayer } from './VideoPlayer'

// jsdom plays no media: play() and pause() are stood in for, and what is playing is kept here.
const playing = new WeakSet<HTMLMediaElement>()
beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(function (this: HTMLMediaElement) {
    return !playing.has(this)
  })
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    playing.add(this)
    this.dispatchEvent(new Event('play'))
    return Promise.resolve()
  })
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
    playing.delete(this)
    this.dispatchEvent(new Event('pause'))
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

/** A video that is `duration` seconds long, its metadata read. */
function lasting(video: HTMLVideoElement, duration: number) {
  Object.defineProperty(video, 'duration', { value: duration })
  act(() => void video.dispatchEvent(new Event('durationchange')))
}

describe('the video player', () => {
  function player() {
    const { container } = render(<VideoPlayer src="/clip.mp4" />)
    const video = container.querySelector('video')!
    lasting(video, 95)
    return { video, box: container.querySelector('.video-player') as HTMLElement }
  }

  it('shows no controls of Chromium’s own, but its own bar', () => {
    const { video } = player()
    expect(video.controls).toBe(false)
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy()
    expect(screen.getByText('0:00 / 1:35')).toBeTruthy()
  })

  it('plays and pauses from its button and a click on the picture', () => {
    const { video } = player()
    fireEvent.click(screen.getByRole('button', { name: 'Play' }))
    expect(video.paused).toBe(false)
    fireEvent.click(video)
    expect(video.paused).toBe(true)
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy()
  })

  it('goes to where the scrubber is dragged, and shows the time there', () => {
    const { video } = player()
    fireEvent.change(screen.getByRole('slider', { name: 'Position' }), { target: { value: '61' } })
    expect(video.currentTime).toBe(61)
    act(() => void video.dispatchEvent(new Event('timeupdate')))
    expect(screen.getByText('1:01 / 1:35')).toBeTruthy()
  })

  it('mutes, and steps through its speeds', async () => {
    const { video } = player()
    fireEvent.click(screen.getByRole('button', { name: 'Mute' }))
    expect(video.muted).toBe(true)
    const speed = screen.getByRole('button', { name: 'Speed' })
    fireEvent.click(speed)
    expect(video.playbackRate).toBe(1.5)
    // jsdom tells of the new speed in a task of its own, as browsers do.
    await screen.findByText('1.5×')
    fireEvent.click(speed)
    fireEvent.click(speed)
    expect(video.playbackRate).toBe(1)
  })

  it('takes its keys while it has focus, and keeps them from the window', () => {
    const { video, box } = player()
    const window = vi.fn()
    document.addEventListener('keydown', window)
    // A real keyboard sends code too, which keyOf reads.
    const press = (key: string, code: string) => fireEvent.keyDown(box, { key, code })
    press(' ', 'Space')
    expect(video.paused).toBe(false)
    press('k', 'KeyK')
    expect(video.paused).toBe(true)
    video.currentTime = 20
    press('ArrowRight', 'ArrowRight')
    expect(video.currentTime).toBe(25)
    press('ArrowLeft', 'ArrowLeft')
    press('ArrowLeft', 'ArrowLeft')
    expect(video.currentTime).toBe(15)
    press('m', 'KeyM')
    expect(video.muted).toBe(true)
    expect(window).not.toHaveBeenCalled()
    fireEvent.keyDown(box, { key: 'k', code: 'KeyK', metaKey: true })
    expect(window).toHaveBeenCalledOnce()
    document.removeEventListener('keydown', window)
  })

  it('goes full screen with its box, controls and all', () => {
    const { box } = player()
    box.requestFullscreen = vi.fn(() => Promise.resolve())
    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }))
    expect(box.requestFullscreen).toHaveBeenCalledOnce()
  })
})

describe('videos in mail and feeds', () => {
  // jsdom lays nothing out, so what is in view is told by hand.
  let inView: ((video: Element, visible: boolean) => void) | undefined
  function frame(html: string, reducedMotion = false) {
    inView = undefined
    document.body.innerHTML = html
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: reducedMotion && query.includes('reduce') }))
    vi.stubGlobal('IntersectionObserver', class {
      watched = new Set<Element>()
      constructor(seen: IntersectionObserverCallback) {
        inView = (target, isIntersecting) => this.watched.has(target) && seen([{ target, isIntersecting } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
      }
      observe(target: Element) {
        this.watched.add(target)
      }
    })
    act(() => playersIn(document))
    return [...document.querySelectorAll('video')]
  }

  it('get the player in place of Chromium’s controls', () => {
    const [video] = frame('<p><video controls src="https://example.com/talk.mp4"></video></p>')
    expect(video.controls).toBe(false)
    expect(video.parentElement!.matches('.video-player')).toBe(true)
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy()
  })

  it('show a muted autoplay one as a moving picture: no controls, playing while in view, as a sandboxed frame ignores autoplay', () => {
    const [loop] = frame('<video autoplay muted loop controls src="https://example.com/loop.webm"></video>')
    expect([loop.controls, document.querySelector('.video-player')]).toEqual([false, null])
    inView!(loop, true)
    expect(loop.paused).toBe(false)
    inView!(loop, false)
    expect(loop.paused).toBe(true)
  })

  it('let a click pause a moving picture, which stays paused when it comes back into view', () => {
    const [loop] = frame('<video autoplay muted loop src="https://example.com/loop.webm"></video>')
    inView!(loop, true)
    fireEvent.click(loop)
    expect(loop.paused).toBe(true)
    inView!(loop, false)
    inView!(loop, true)
    expect(loop.paused).toBe(true)
    fireEvent.click(loop)
    expect(loop.paused).toBe(false)
  })

  it('keep moving pictures still when the Mac reduces motion', () => {
    frame('<video autoplay muted loop src="https://example.com/loop.webm"></video>', true)
    expect(inView).toBeUndefined()
  })
})
