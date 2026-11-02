import { execFileSync } from 'node:child_process'

/*
 * Picks the Linux keyring that holds the key encrypting stored secrets. Electron chooses a keyring by desktop name; on
 * an unknown desktop (Hyprland, Sway, i3) it falls back to a key shared by every install, even when a Secret Service
 * (GNOME Keyring, KeePassXC, KWallet 6) is running. In that case Dispatch requests the Secret Service. KDE keeps
 * Electron's own KWallet choice, since data sealed there opens only there, and an explicit --password-store wins.
 */

const SECRET_SERVICE = 'org.freedesktop.secrets'

/** The `--password-store` value to give Electron, or null to leave Electron's choice. */
export function passwordStore({ env = process.env, argv = process.argv, secretService = hasSecretService } = {}) {
  if (argv.some((arg) => arg.startsWith('--password-store'))) return null
  if (/KDE/i.test(env.XDG_CURRENT_DESKTOP ?? '') || env.KDE_SESSION_VERSION) return null
  return secretService() ? 'gnome-libsecret' : null
}

/** Whether the session D-Bus has a Secret Service running or activatable. */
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
