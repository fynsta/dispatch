import { execFileSync } from 'node:child_process'
import { SECOND_MS } from '../server/text/dates.ts'

const SECRET_SERVICE = 'org.freedesktop.secrets'

export function passwordStore({ env = process.env, argv = process.argv, secretService = hasSecretService } = {}) {
  if (argv.some((arg) => arg.startsWith('--password-store'))) return null
  // Electron falls back to a key shared by every install on desktops it doesn't know (Sway, i3), even with a Secret Service running.
  if (/KDE/i.test(env.XDG_CURRENT_DESKTOP ?? '') || env.KDE_SESSION_VERSION) return null
  return secretService() ? 'gnome-libsecret' : null
}

function hasSecretService() {
  const names = (method: string) =>
    execFileSync('dbus-send', ['--session', '--print-reply', '--dest=org.freedesktop.DBus', '/org/freedesktop/DBus', `org.freedesktop.DBus.${method}`], {
      encoding: 'utf8',
      timeout: SECOND_MS,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  try {
    return [names('ListNames'), names('ListActivatableNames')].some((reply) => reply.includes(`"${SECRET_SERVICE}"`))
  } catch {
    return false
  }
}
