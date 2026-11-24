import { EventEmitter } from 'node:events'
import { mkdirSync } from 'node:fs'
import type { Notification } from 'electron'
import { join } from 'node:path'
import { safeName } from '../server/text/filenames.ts'
import { writeFresh } from '../server/freshFile.ts'
import { pdf } from './print.ts'
import type { Abilities } from '../server/api/desktop.js'
import type { Broadcast } from '../server/events.js'

const made = (folder: string) => (mkdirSync(folder, { recursive: true }), folder)

let shown = 0

/**
 * With DISPATCH_NOTIFY=page, a demo's notifications show in the filmed page rather than on the screen: each is told to
 * it by `broadcast` with what the system's would show, and told again `gone` when it is taken back.
 */
export const pageNotifications = process.env.DISPATCH_NOTIFY === 'page'
  ? (broadcast: Broadcast) => (options: Electron.NotificationConstructorOptions) => {
      const id = String(++shown)
      const { title, subtitle, body, icon, actions } = options
      const notification = Object.assign(new EventEmitter(), {
        show: () =>
          broadcast({
            type: 'demo-notification',
            id,
            title,
            subtitle,
            body,
            ...(icon && typeof icon !== 'string' && { icon: icon.toDataURL() }),
            actions: (actions ?? []).map((a) => a.text ?? ''),
          }),
        close: () => (broadcast({ type: 'demo-notification', id, gone: true }), notification.emit('close')),
      })
      return notification as unknown as Notification
    }
  : null

/**
 * What a demo's headless backend (scripts/demo/run.sh) does where no dialog or window may show: with DISPATCH_PRINT_TO,
 * printing writes a PDF into it and Save all saves into its Downloads without asking; with DISPATCH_WINDOWS=page, draft
 * windows open and close inside the filmed page, told by `broadcast`.
 */
export function demoAbilities(broadcast: Broadcast): Abilities {
  const saved = process.env.DISPATCH_PRINT_TO
  return {
    print: saved ? async (html, allowed, title) => writeFresh(made(saved), `${safeName(`Printed ${title}`)}.pdf`, await pdf(html, allowed)) : undefined,
    chooseFolder: saved ? () => made(join(saved, 'Downloads')) : undefined,
    windows:
      process.env.DISPATCH_WINDOWS === 'page'
        ? {
            open: (id) => broadcast({ type: 'demo-window', id, open: true }),
            close: (id) => broadcast({ type: 'demo-window', id, open: false }),
            view: (id, link) => broadcast({ type: 'demo-window', id, open: true, main: true, link }),
          }
        : undefined,
  }
}
