import { useCallback, useRef } from 'react'
import { motionAllowed } from './appearance'

const FADING = 200

export function fadesOut(element: HTMLElement | null) {
  return () => {
    if (element?.isConnected && motionAllowed()) fadeOut(element)
  }
}

export function useFadingRef<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const held = useCallback((element: T | null) => ((ref.current = element), fadesOut(element)), [])
  return [ref, held] as const
}

function fadeOut(element: HTMLElement) {
  const ghost = element.cloneNode(true) as HTMLElement
  const copies = ghost.querySelectorAll<HTMLElement>('*')
  const pairs = [...element.querySelectorAll<HTMLElement>('*')].map((was, i) => [was, copies[i]] as const)
  for (const [was, copy] of pairs) {
    if (was instanceof HTMLInputElement || was instanceof HTMLTextAreaElement || was instanceof HTMLSelectElement) (copy as typeof was).value = was.value
    if (was === document.activeElement) copy.classList.add('was-focused')
    copy.removeAttribute('id')
    copy.removeAttribute('name')
  }
  ghost.removeAttribute('id')
  ghost.removeAttribute('role')
  ghost.classList.add('fading-out')
  ghost.setAttribute('aria-hidden', 'true')
  ghost.inert = true
  element.after(ghost)
  for (const [was, copy] of pairs) if (was.scrollTop || was.scrollLeft) copy.scrollTo(was.scrollLeft, was.scrollTop)
  setTimeout(() => ghost.remove(), FADING)
}
