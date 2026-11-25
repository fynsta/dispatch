import { useLayoutEffect, type RefObject } from 'react'
import { motionAllowed } from './appearance'

const FADING = 200

export function useFadeOut(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const element = ref.current
    return () => {
      if (element?.isConnected && motionAllowed()) fadeOut(element)
    }
  }, [])
}

function fadeOut(element: HTMLElement) {
  const ghost = element.cloneNode(true) as HTMLElement
  const pairs = [...element.querySelectorAll<HTMLElement>('*')].map((was, i) => [was, ghost.querySelectorAll<HTMLElement>('*')[i]] as const)
  for (const [was, copy] of pairs) {
    if (was instanceof HTMLInputElement || was instanceof HTMLTextAreaElement || was instanceof HTMLSelectElement) (copy as typeof was).value = was.value
    if (was === document.activeElement) copy.classList.add('was-focused')
  }
  ghost.removeAttribute('role')
  ghost.classList.add('fading-out')
  ghost.setAttribute('aria-hidden', 'true')
  ghost.inert = true
  document.body.append(ghost)
  for (const [was, copy] of pairs) if (was.scrollTop || was.scrollLeft) copy.scrollTo(was.scrollLeft, was.scrollTop)
  setTimeout(() => ghost.remove(), FADING)
}
