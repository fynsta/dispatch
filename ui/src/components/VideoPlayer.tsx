import { Maximize, Minimize, Pause, Play, Volume2, VolumeX } from 'lucide-react'
import { useEffect, useReducer } from 'react'
import { createRoot } from 'react-dom/client'
import { motionAllowed } from '../appearance'
import { t } from '../i18n'
import { keyOf, titled } from '../keys'

const SPEEDS = [1, 1.5, 2]
const SKIP = 5
const EVENTS = ['play', 'pause', 'timeupdate', 'durationchange', 'volumechange', 'ratechange']

const clock = (seconds: number) => {
  const whole = Math.floor(Number.isFinite(seconds) ? seconds : 0)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

const toggle = (video: HTMLVideoElement) => (video.paused ? video.play().catch(() => {}) : video.pause())

function fullScreen(box: Element) {
  const doc = box.ownerDocument
  return doc.fullscreenElement === box ? doc.exitFullscreen() : box.requestFullscreen()
}

const KEYS: Record<string, (video: HTMLVideoElement) => unknown> = {
  Space: toggle,
  K: toggle,
  '←': (video) => (video.currentTime = Math.max(0, video.currentTime - SKIP)),
  '→': (video) => (video.currentTime += SKIP),
  M: (video) => (video.muted = !video.muted),
  F: (video) => fullScreen(video.parentElement!),
}

/** The bar over `video`, whose parent is its box (`.video-player`), and the keys the box takes while it has focus. */
function VideoControls({ video }: { video: HTMLVideoElement }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  const box = video.parentElement!

  useEffect(() => {
    const doc = box.ownerDocument
    box.tabIndex = 0
    const click = () => (box.focus({ preventScroll: true }), toggle(video))
    const keys = (e: KeyboardEvent) => {
      const act = KEYS[keyOf(e) ?? '']
      if (!act) return
      e.preventDefault()
      e.stopPropagation()
      act(video)
    }
    EVENTS.forEach((name) => video.addEventListener(name, redraw))
    doc.addEventListener('fullscreenchange', redraw)
    video.addEventListener('click', click)
    box.addEventListener('keydown', keys)
    return () => {
      EVENTS.forEach((name) => video.removeEventListener(name, redraw))
      doc.removeEventListener('fullscreenchange', redraw)
      video.removeEventListener('click', click)
      box.removeEventListener('keydown', keys)
    }
  }, [video])

  const full = box.ownerDocument.fullscreenElement === box
  return (
    <div className="video-player-bar" data-paused={video.paused || undefined}>
      <button aria-label={video.paused ? t('Play') : t('Pause')} title={titled(video.paused ? t('Play') : t('Pause'), 'Space')} onClick={() => toggle(video)}>
        {video.paused ? <Play size={16} /> : <Pause size={16} />}
      </button>
      <input
        type="range"
        aria-label={t('Position')}
        min={0}
        max={Number.isFinite(video.duration) ? video.duration : 0}
        step="any"
        value={video.currentTime}
        onChange={(e) => (video.currentTime = Number(e.target.value))}
      />
      <span className="video-player-time">{`${clock(video.currentTime)} / ${clock(video.duration)}`}</span>
      <button aria-label={video.muted ? t('Unmute') : t('Mute')} title={titled(video.muted ? t('Unmute') : t('Mute'), 'M')} onClick={() => KEYS.M(video)}>
        {video.muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
      </button>
      <button className="video-player-speed" aria-label={t('Speed')} title={t('Speed')} onClick={() => (video.playbackRate = SPEEDS[(SPEEDS.indexOf(video.playbackRate) + 1) % SPEEDS.length])}>
        {`${video.playbackRate}×`}
      </button>
      <button aria-label={full ? t('Exit full screen') : t('Full screen')} title={titled(full ? t('Exit full screen') : t('Full screen'), 'F')} onClick={() => fullScreen(box)}>
        {full ? <Minimize size={16} /> : <Maximize size={16} />}
      </button>
    </div>
  )
}

/** A video with Dispatch's controls in place of Chromium's. */
export function VideoPlayer({ src }: { src: string }) {
  const [video, setVideo] = useReducer((_: HTMLVideoElement | null, next: HTMLVideoElement | null) => next, null)
  return (
    <div className="video-player">
      <video ref={setVideo} src={src} />
      {video && <VideoControls video={video} />}
    </div>
  )
}

/**
 * Gives the videos in a mail frame Dispatch's controls. A muted autoplay video (a blog's moving picture) gets none: it
 * plays while in view, as a sandboxed frame ignores autoplay, and a click pauses it until clicked again.
 */
export function playersIn(doc: Document) {
  const loops: HTMLVideoElement[] = []
  for (const video of doc.querySelectorAll('video')) {
    video.controls = false
    if (video.hasAttribute('autoplay') && video.hasAttribute('muted')) {
      loops.push(video)
      continue
    }
    const box = doc.createElement('span')
    box.className = 'video-player'
    video.replaceWith(box)
    const bar = doc.createElement('span')
    box.append(video, bar)
    createRoot(bar).render(<VideoControls video={video} />)
  }
  moving(loops)
}

/** Plays `loops` while in view, unless the Mac reduces motion; a click pauses one until clicked again. */
function moving(loops: HTMLVideoElement[]) {
  const held = new WeakSet<HTMLVideoElement>()
  for (const video of loops) {
    video.addEventListener('click', () => {
      if (video.paused) held.delete(video)
      else held.add(video)
      toggle(video)
    })
  }
  const view = loops[0]?.ownerDocument.defaultView as (Window & typeof globalThis) | null | undefined
  if (!view?.IntersectionObserver || !motionAllowed(view)) return
  const watch = new view.IntersectionObserver((seen) => {
    for (const { target, isIntersecting } of seen) {
      const video = target as HTMLVideoElement
      if (!isIntersecting) video.pause()
      else if (!held.has(video)) video.play().catch(() => {})
    }
  })
  loops.forEach((video) => watch.observe(video))
}
