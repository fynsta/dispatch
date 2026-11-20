import type { ReactNode } from 'react'
import { offMac } from '../../server/text/system.ts'

/**
 * The operating system Dispatch runs on (the browser's, in a browser). It decides key labels (⌘ is Ctrl off the Mac)
 * and wording ("this Mac" becomes "this computer").
 */
export type System = 'mac' | 'windows' | 'linux'

function systemOf(platform: string): System {
  if (/^Mac|iPhone|iPad/i.test(platform)) return 'mac'
  if (/^Win/i.test(platform)) return 'windows'
  return 'linux'
}

export const system = systemOf(navigator.platform || navigator.userAgent)
export const mac = system === 'mac'

/**
 * Off the Mac, replaces "this Mac" / "another Mac" (English) and "diesem Mac" etc. (German, article unchanged) with
 * "computer". Also accepts the pieces `tx` returns, which may contain elements.
 */
export function computer(text: string): string
export function computer(pieces: ReactNode[]): ReactNode[]
export function computer(text: string | ReactNode[]) {
  if (mac) return text
  return typeof text === 'string' ? offMac(text) : text.map((piece) => (typeof piece === 'string' ? offMac(piece) : piece))
}
