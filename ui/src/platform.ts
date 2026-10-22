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
/**
 * Text that names this Mac, in English or German, naming this computer off the Mac: "this Mac" is "this computer", and
 * "diesem Mac" "diesem Computer", whose article is the same.
 */
export const computer = (text: string) =>
  mac ? text : text.replace(/\bthis Mac\b/g, 'this computer').replace(/\b(diese[mnrs]?|Ihre[mnrs]?|Ihr) Mac(s?)\b/g, '$1 Computer$2')
/** The system's name, for what it keeps or asks itself. */
export const systemName = { mac: 'macOS', windows: 'Windows', linux: 'Linux' }[system]
/** Who keeps the key Dispatch's secrets are encrypted with. */
export const keyKeeper = { mac: 'a key macOS keeps in the Keychain', windows: 'a key Windows keeps for your account', linux: 'a key your keyring keeps' }[system]
