import type { ReactNode } from 'react'

/**
 * The system Dispatch runs on, which the keys and a few words follow: ⌘ on a Mac is Ctrl on Windows and Linux, and
 * "this Mac" is "this computer" there. In a browser it is the browser's system.
 */
export type System = 'mac' | 'windows' | 'linux'

export function systemOf(platform: string): System {
  if (/^Mac|iPhone|iPad/i.test(platform)) return 'mac'
  if (/^Win/i.test(platform)) return 'windows'
  return 'linux'
}

export const system = systemOf(navigator.platform || navigator.userAgent)
export const mac = system === 'mac'
const offMac = (text: string) =>
  text.replace(/\b([Tt]his|another) Mac\b/g, '$1 computer').replace(/\b([Dd]iese[mnrs]?|[Ii]hre[mnrs]?|Ihr|andere[mnrs]?) Mac(s?)\b/g, '$1 Computer$2')

/**
 * Text that names this Mac, in English or German, naming this computer off the Mac: "this Mac" is "this computer",
 * "another Mac" "another computer", and "diesem Mac" "diesem Computer", whose article is the same. Takes what `tx`
 * gives too, a text with elements in it.
 */
export function computer(text: string): string
export function computer(pieces: ReactNode[]): ReactNode[]
export function computer(text: string | ReactNode[]) {
  if (mac) return text
  return typeof text === 'string' ? offMac(text) : text.map((piece) => (typeof piece === 'string' ? offMac(piece) : piece))
}
/** The system's name, for what it keeps or asks itself. */
export const systemName = { mac: 'macOS', windows: 'Windows', linux: 'Linux' }[system]
/** Who keeps the key Dispatch's secrets are encrypted with. */
export const keyKeeper = { mac: 'a key macOS keeps in the Keychain', windows: 'a key Windows keeps for your account', linux: 'a key your keyring keeps' }[system]
