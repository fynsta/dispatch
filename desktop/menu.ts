import { app, Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { commanded, keymap } from '../server/keys.ts'
import { language, t } from '../server/text/words.ts'
import type { ServerEvent } from '../server/events.js'
import type { Abilities } from '../server/api/desktop.js'

const mac = process.platform === 'darwin'

export type Item = MenuItemConstructorOptions

/**
 * Converts a shortcut key ("⇧M", "⌥⌘U") to an Electron accelerator ("Shift+M", "Alt+Cmd+U"); a sequence such as
 * "G I" has none. Off the Mac ⌘ is Ctrl and ⌃ is the Windows or Super key, matching the window.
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
 * The menu bar: the standard App, Edit and Window menus plus Dispatch's own commands, which the window runs like the
 * palette does. Each item shows its shortcut's key (server/keys.ts) or the one set in Settings → Shortcuts.
 *
 * The window sees every key first and handles its own, so a key that reaches the menu was one the window ignored: such
 * an item only runs on a click. Menu-only keys, such as ⌘R for Refresh, are never handled by the window and run either
 * way, provided they have ⌘ or ⌃. Windows and Linux would deliver keys to the menu before the window (breaking C in the
 * composer, for one), so there an item only displays the window's key.
 *
 * On a Mac the settings are in the app menu; elsewhere they are in File, next to Quit, and About is in Help.
 *
 * `show` sends a command to the frontmost window, `openWindow` opens another window, `zoomBy` zooms every window,
 * `updates()` returns the self-update ability where there is one, and `installCommand` links the `dispatch` command
 * into the user's PATH where possible.
 */
export function menuBar({ show, openWindow, zoomBy, updates, installCommand }: { installCommand?: () => unknown; show: (event: ServerEvent) => void; openWindow: (options: { link?: string }) => BrowserWindow; zoomBy: (by: number) => void; updates: () => Abilities['updates'] }) {
  let keys = keymap({}, mac)

  function set() {
    const separator: Item = { type: 'separator' }
    const command: (label: string, id: string, own?: boolean, run?: () => unknown) => Item = (label, id, own = false, run = () => show({ type: 'command', id })): Item => {
      const key = keys[id]?.find((k) => !k.includes(' '))
      const click: Item['click'] = (item, window, event) => (event?.triggeredByAccelerator && !(own && commanded(key ?? ''))) || run()
      return { label, accelerator: accelerator(key), ...(!mac && { registerAccelerator: own }), click }
    }
    // Opens a window directly, without asking a frontmost window: another main window, or one at Calendar, Tasks, People or Feeds.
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
    // Electron labels the standard items in English regardless of language, so other languages label them here.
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
          // Speech is Mac-only.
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
            // ⌘+ is ⇧⌘= where + shares the = key, so a hidden ⌘= item zooms in too, as in Safari. Even hidden it needs a
            // label: Electron throws for an item without one and Dispatch would never open.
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
        // Dispatch's own items in every language; macOS appends its list of windows below them. Off the Mac, Minimize has
        // its own German label, because macOS's wording refers to the Dock.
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
    /** Builds the menu bar; call again when the language changes. */
    set,
    /** Applies the keys changed in Settings → Shortcuts, `changed` by shortcut ID. */
    keys(changed: Record<string, string[]> | undefined) {
      keys = keymap(changed ?? {}, mac)
      set()
    },
    /**
     * Makes the menu take only keys with ⌘ or ⌃ from `window`. macOS highlights a menu title for each key matching one of
     * its items, and a letter typed into a field reaches the menu after the page, so typing "hi" flashed View and Message.
     * Off the Mac the menu only takes its own keys anyway, and Alt alone shows it.
     */
    takeKeysFrom(window: BrowserWindow) {
      if (mac) window.webContents.on('before-input-event', (event, input) => window.webContents.setIgnoreMenuShortcuts(!input.meta && !input.control))
    },
  }
}
