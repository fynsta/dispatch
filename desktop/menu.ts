import { app, Menu } from 'electron'
import { commanded, keymap } from '../server/keys.ts'
import { language, t } from '../server/words.ts'

const mac = process.platform === 'darwin'

export type Item = import('electron').MenuItemConstructorOptions

/**
 * A key as the shortcuts write it, "⇧M" or "⌥⌘U", as the menu bar does, "Shift+M" or "Alt+Cmd+U"; a sequence such as
 * "G I" has none. Off the Mac ⌘ is Ctrl and ⌃ the Windows or Super key, as the window takes them there.
 */
export function accelerator(key: string | undefined) {
  if (!key || key.includes(' ')) return undefined
  const words: Record<string, string> = { '⌃': mac ? 'Ctrl' : 'Super', '⌥': 'Alt', '⇧': 'Shift', '⌘': mac ? 'Cmd' : 'Ctrl' }
  const named: Record<string, string> = { '↵': 'Enter', '⌫': 'Backspace', '⌦': 'Delete', '←': 'Left', '→': 'Right', '↑': 'Up', '↓': 'Down', '+': 'Plus' }
  const mods = (/^[⌃⌥⇧⌘]*/.exec(key) as RegExpExecArray)[0]
  const rest = key.slice(mods.length)
  return [...[...mods].map((m) => words[m]), named[rest] ?? rest].join('+')
}

/**
 * The menu bar: the standard App, Edit and Window menus, and Dispatch's own commands, which the window runs as its
 * palette would. Each item shows its shortcut's key (server/keys.ts), or the one Settings → Shortcuts gave it.
 *
 * The window sees every key first and handles its own, so a key that reaches the menu is one it left alone: only a
 * click runs such an item. The menu's own keys, such as ⌘R for Refresh, are ones the window never handles, and run it
 * either way, as long as they have ⌘ or ⌃. Windows and Linux would take the keys before the window does, C from the
 * composer among them, so there an item only shows the window's keys.
 *
 * On a Mac the settings are in the app menu; elsewhere, in File, with Quit, and About is in Help.
 *
 * `show` sends the window in front a command, `openWindow` opens another, `zoomBy` zooms every window, and `updates()` is
 * how Dispatch updates itself, where it does; `installCommand` links the `dispatch` command into the user's PATH, where it can.
 */
export function menuBar({ show, openWindow, zoomBy, updates, installCommand }: { installCommand?: () => unknown; show: (event: import('../server/events.js').ServerEvent) => void; openWindow: (options: { link?: string }) => import('electron').BrowserWindow; zoomBy: (by: number) => void; updates: () => import('../server/api/desktop.js').Abilities['updates'] }) {
  let keys = keymap({}, mac)

  function set() {
    const separator: Item = { type: 'separator' }
    const command: (label: string, id: string, own?: boolean, run?: () => unknown) => Item = (label, id, own = false, run = () => show({ type: 'command', id })): Item => {
      const key = keys[id]?.find((k) => !k.includes(' '))
      const click: Item['click'] = (item, window, event) => (event?.triggeredByAccelerator && !(own && commanded(key ?? ''))) || run()
      return { label, accelerator: accelerator(key), ...(!mac && { registerAccelerator: own }), click }
    }
    // A window opened here, without one in front to ask: another main window, or one at Calendar, Tasks, People or Feeds.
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
    // Electron names the standard items in English whatever the language, so in another they are named here.
    const english = language() === 'en'
    const standard: (role: Item['role'], label: string, submenu?: Item[]) => Item = (role, label, submenu): Item => (english ? { role } : { role, label: t(label, { name: app.name }), ...(submenu && { submenu }) })
    const settings = [command(t('Settings…'), 'settings'), command(t('Appearance…'), 'appearance'), command(t('Signatures, Snippets and Templates…'), 'writing'), command(t('Send-as Addresses…'), 'identities')]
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
              { label: t('File'), submenu: [...file, standard('close', 'Close Window')] },
            ]
          : [{ label: t('File'), submenu: [...file, ...settings, separator, standard('close', 'Close Window'), standard('quit', 'Quit {name}')] }]),
        standard('editMenu', 'Edit', [
          ...edit,
          // Speaking is the Mac's.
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
            // ⌘+ is ⇧⌘= where + is over =, so ⌘= zooms in too, unseen in the menu, as in Safari. Unseen, it still needs a
            // label: Electron throws for an item without one, and Dispatch would never open.
            { label: t('Actual Size'), accelerator: 'CmdOrCtrl+0', click: () => zoomBy(0) },
            { label: t('Zoom In'), accelerator: 'CmdOrCtrl+Plus', click: () => zoomBy(1) },
            { label: t('Zoom In'), accelerator: 'CmdOrCtrl+=', visible: false, acceleratorWorksWhenHidden: true, click: () => zoomBy(1) },
            { label: t('Zoom Out'), accelerator: 'CmdOrCtrl+-', click: () => zoomBy(-1) },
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
        // Its own items, in every language, with macOS's list of the windows below them. Off the Mac, Minimize has German of
        // its own, as macOS's names the Dock.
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
            command(t('Report a Bug…'), 'report-bug'),
            ...(installCommand ? [{ label: t('Install Command Line Tool…'), click: () => installCommand() }] : []),
            ...(updates() ? [{ label: t('Check for Updates…'), click: () => updates()?.check({ manual: true }) }] : []),
            ...(mac ? [] : [separator, command(t('About {name}', { name: app.name }), 'about')]),
          ],
        },
      ]),
    )
  }

  return {
    /** Sets the menu bar, again once the language Dispatch speaks changes. */
    set,
    /**
     * Shows the keys Settings → Shortcuts changed, `changed` by shortcut.
     */
    keys(changed: Record<string, string[]> | undefined) {
      keys = keymap(changed ?? {}, mac)
      set()
    },
    /**
     * The menu takes only keys with ⌘ or ⌃ from `window`. macOS lights up a menu's title for each key that matches one of
     * its items, and a letter typed into a field reaches the menu after the page, so typing "hi" flashed View and Message.
     * Off the Mac the menu takes only its own keys anyway, and needs Alt alone to show itself.
     */
    takeKeysFrom(window: import('electron').BrowserWindow) {
      if (mac) window.webContents.on('before-input-event', (event, input) => window.webContents.setIgnoreMenuShortcuts(!input.meta && !input.control))
    },
  }
}
