import { execFileSync } from 'node:child_process'

/*
 * Where Linux keeps the key secrets are encrypted with. Electron picks a keyring by the desktop's name, so on one it
 * doesn't know, as Hyprland, Sway or i3, it uses the key every copy shares even where a Secret Service runs (GNOME
 * Keyring, KeePassXC, KWallet 6). There Dispatch asks for the Secret Service. KDE keeps KWallet, which Electron already
 * picks, as what it sealed opens only there; one picked with --password-store stays as picked.
 */

const SECRET_SERVICE = 'org.freedesktop.secrets'

/** `--password-store`'s value for Electron, or null to leave its own choice. */
export function passwordStore({ env = process.env, argv = process.argv, secretService = hasSecretService } = {}) {
  if (argv.some((arg) => arg.startsWith('--password-store'))) return null
  if (/KDE/i.test(env.XDG_CURRENT_DESKTOP ?? '') || env.KDE_SESSION_VERSION) return null
  return secretService() ? 'gnome-libsecret' : null
}

/** Whether the session's D-Bus has a Secret Service running, or one it starts when asked. */
function hasSecretService() {
  const names = (method: string) =>
    execFileSync('dbus-send', ['--session', '--print-reply', '--dest=org.freedesktop.DBus', '/org/freedesktop/DBus', `org.freedesktop.DBus.${method}`], {
      encoding: 'utf8',
      timeout: 1000,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  try {
    return [names('ListNames'), names('ListActivatableNames')].some((reply) => reply.includes(`"${SECRET_SERVICE}"`))
  } catch {
    return false
  }
}
