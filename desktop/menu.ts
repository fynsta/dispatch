import { app, Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { commanded, keymap, spelledKey } from '../server/keys.ts'
import { language, t } from '../server/text/words.ts'
import type { ServerEvent } from '../server/events.ts'
import type { Abilities } from '../server/api/desktop.ts'

const mac = process.platform === 'darwin'

export type Item = MenuItemConstructorOptions

function accelerator(key: string | undefined) {
  if (!key || key.includes(' ')) return undefined
  return spelledKey(key, { '⌃': mac ? 'Ctrl' : 'Super', '⌥': 'Alt', '⇧': 'Shift', '⌘': mac ? 'Cmd' : 'Ctrl' }, { '←': 'Left', '→': 'Right', '↑': 'Up', '↓': 'Down', '+': 'Plus' })
}

export function menuBar({ show, openWindow, zoomBy, updates, installCommand }: { installCommand: () => unknown; show: (event: ServerEvent) => void; openWindow: (options: { link?: string }) => BrowserWindow; zoomBy: (by: number) => void; updates: () => Abilities['updates'] }) {
  let keys = keymap({}, mac)

  function set() {
    const separator: Item = { type: 'separator' }
    const command: (label: string, id: string, own?: boolean, run?: () => unknown) => Item = (label, id, own = false, run = () => show({ type: 'command', id })): Item => {
      const key = keys[id]?.find((k) => !k.includes(' '))
      const click: Item['click'] = (item, window, event) => (event?.triggeredByAccelerator && !(own && commanded(key ?? ''))) || run()
      return { label, accelerator: accelerator(key), ...(!mac && { registerAccelerator: own }), click }
    }
    const zooming = (label: string, accelerator: string, by: number): Item => ({
      label,
      accelerator,
      ...(!mac && { registerAccelerator: false }),
      click: (item, window, event) => event?.triggeredByAccelerator || zoomBy(by),
    })
    const opening: (label: string, id: string, link?: string) => Item = (label, id, link): Item => command(label, id, false, () => openWindow({ link }).focus())
    const newWindows = [
      opening(t('New Window'), 'window-new'),
      command(t('Open in New Window'), 'window-open'),
      separator,
      opening(t('Calendar in New Window'), 'window-calendar', 'dispatch://calendar'),
      opening(t('Tasks in New Window'), 'window-tasks', 'dispatch://tasks'),
      opening(t('People in New Window'), 'window-people', 'dispatch://people'),
      opening(t('Feeds in New Window'), 'window-feeds', 'dispatch://feeds'),
    ]
    // Electron labels the standard items in English regardless of language.
    const english = language() === 'en'
    const standard: (role: Item['role'], label: string, submenu?: Item[]) => Item = (role, label, submenu): Item => (english ? { role } : { role, label: t(label, { name: app.name }), ...(submenu && { submenu }) })
    const settings = [command(t('Settings'), 'settings'), command(t('Appearance'), 'appearance'), command(t('Signatures, Snippets and Templates'), 'writing'), command(t('Send-as Addresses'), 'identities')]
    const file = [
      newWindows[0],
      command(t('Compose'), 'compose'),
      command(t('Search'), 'search'),
      command(t('Save Search…'), 'save-search'),
      separator,
      command(t('Save as PDF…'), 'save-pdf'),
      command(t('Save as .eml…'), 'save-eml'),
      command(t('Save Conversation as mbox…'), 'save-mbox'),
      command(t('Save All Attachments…'), 'save-attachments'),
      command(t('Print…'), 'print'),
      separator,
      command(t('Import Mail into This Folder…'), 'import-mail'),
      command(t('Export This Folder as mbox…'), 'export-folder'),
      separator,
      command(t('Add Account…'), 'add-account'),
      separator,
    ]
    const edit = [
      standard('undo', 'Undo'),
      standard('redo', 'Redo'),
      separator,
      standard('cut', 'Cut'),
      standard('copy', 'Copy'),
      standard('paste', 'Paste'),
      standard('pasteAndMatchStyle', 'Paste and Match Style'),
      standard('delete', 'Delete'),
      standard('selectAll', 'Select All'),
    ]
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        ...(mac
          ? [
              {
                role: ('appMenu' as const),
                submenu: [
                  command(t('About {name}', { name: app.name }), 'about'),
                  separator,
                  ...settings,
                  separator,
                  standard('services', 'Services'),
                  separator,
                  standard('hide', 'Hide {name}'),
                  standard('hideOthers', 'Hide Others'),
                  standard('unhide', 'Show All'),
                  separator,
                  standard('quit', 'Quit {name}'),
                ],
              },
              { label: t('File', undefined, 'menu'), submenu: [...file, standard('close', 'Close Window')] },
            ]
          : [{ label: t('File'), submenu: [...file, ...settings, separator, standard('close', 'Close Window'), standard('quit', 'Quit {name}')] }]),
        standard('editMenu', 'Edit', [
          ...edit,
          ...(mac ? [separator, { label: t('Speech'), submenu: [standard('startSpeaking', 'Start Speaking'), standard('stopSpeaking', 'Stop Speaking')] }] : []),
        ]),
        {
          label: t('View'),
          submenu: [
            command(t('Command Palette'), 'palette'),
            command(t('Show or Hide Sidebar'), 'sidebar'),
            command(t('Show or Hide Person Panel'), 'person-panel'),
            separator,
            command(t('Refresh'), 'refresh', true),
            separator,
            // Electron throws for an item without a label, even a hidden one.
            zooming(t('Actual Size'), 'CmdOrCtrl+0', 0),
            zooming(t('Zoom In'), 'CmdOrCtrl+Plus', 1),
            { ...zooming(t('Zoom In'), 'CmdOrCtrl+=', 1), visible: false, acceleratorWorksWhenHidden: true },
            zooming(t('Zoom Out'), 'CmdOrCtrl+-', -1),
            separator,
            standard('togglefullscreen', 'Toggle Full Screen'),
          ],
        },
        {
          label: t('Message'),
          submenu: [
            command(t('Move to Folder…'), 'move'),
            command(t('Snooze…'), 'snooze'),
            command(t('Mute or Unmute'), 'mute'),
            separator,
            command(t('Unsubscribe'), 'unsubscribe'),
            command(t('Mark as Spam'), 'spam'),
            separator,
            command(t('Show Original'), 'source'),
          ],
        },
        {
          ...standard('windowMenu', 'Window'),
          submenu: mac
            ? [standard('minimize', 'Minimize'), standard('zoom', 'Zoom'), separator, ...newWindows.slice(1), separator, standard('front', 'Bring All to Front')]
            : [standard('minimize', 'Minimize Window'), separator, ...newWindows.slice(1)],
        },
        {
          ...standard('help', 'Help'),
          submenu: [
            command(t('Keyboard Shortcuts'), 'shortcuts'),
            command(t('Report a Bug'), 'report-bug'),
            { label: t('Install Command Line Tool'), click: () => installCommand() },
            ...(updates() ? [{ label: t('Check for Updates'), click: () => updates()?.check({ manual: true }) }] : []),
            ...(mac ? [] : [separator, command(t('About {name}', { name: app.name }), 'about')]),
          ],
        },
      ]),
    )
  }

  return {
    set,
    keys(changed: Record<string, string[]> | undefined) {
      keys = keymap(changed ?? {}, mac)
      set()
    },
    takeKeysFrom(window: BrowserWindow) {
      if (!mac) return
      window.webContents.on('before-input-event', (event, { type, meta, control }) => {
        // Electron reads this only once the page has answered a key's press, by when its release may have come.
        if (type === 'keyDown') window.webContents.setIgnoreMenuShortcuts(!meta && !control)
      })
    },
  }
}
