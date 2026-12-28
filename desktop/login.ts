import { app } from 'electron'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Abilities } from '../server/api/desktop.ts'

type Login = NonNullable<Abilities['login']>

const loginItem: Login = { on: () => app.getLoginItemSettings().openAtLogin, set: (on) => app.setLoginItemSettings({ openAtLogin: on }) }

const autostart = () => join(app.getPath('appData'), 'autostart', 'com.fynsta.dispatch.desktop')
const quoted = (path: string) => `"${path.replace(/(["\\`$])/g, '\\$1')}"`
const desktopEntry = () => `[Desktop Entry]\nType=Application\nName=Dispatch\nExec=${quoted(process.env.APPIMAGE ?? process.execPath)}\nX-GNOME-Autostart-enabled=true\n`

const autostartEntry: Login = {
  on: () => existsSync(autostart()),
  set: (on) => {
    if (!on) return rmSync(autostart(), { force: true })
    mkdirSync(dirname(autostart()), { recursive: true })
    writeFileSync(autostart(), desktopEntry())
  },
}

export const login = process.platform === 'linux' ? autostartEntry : loginItem
