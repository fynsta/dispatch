import { useContext } from 'react'
import { Keys, type Keymap } from './keys'

/** A line of the sheet: the shortcuts it shows the keys of, by ID (see keys.ts), or keys that never change, and what they do. */
type Line = [string[] | string, string]

const GROUPS: [string, Line[]][] = [
  [
    'Move around',
    [
      [['next', 'previous'], 'Next / previous'],
      ['↑ / ↓', 'Also next / previous'],
      [['open'], 'Open, also ↵'],
      [['back'], 'Back to the list, also Esc'],
      ['Tab / ⇧Tab', 'Next / previous inbox'],
      [['select'], 'Select'],
      [['select-next', 'select-previous'], 'Select the next / previous too'],
      [['next-message', 'previous-message'], 'Next / previous message, reading'],
      [['page-down', 'page-up'], 'Page down / up, reading'],
      [['open-all'], 'Open or fold all, reading'],
      [['search'], 'Search'],
      [['palette'], 'Commands and folders'],
      [['sidebar'], 'Show / hide the sidebar'],
      [['person-panel'], 'Show / hide the person panel, reading'],
      [['person-previous', 'person-next'], 'Previous / next person, reading'],
      [['person-into'], 'Into the person panel, and out'],
      [['day-panel'], 'Show / hide the day'],
      [['person-menu'], 'What to do with the person shown, reading or in People'],
      [['settings'], 'Settings'],
    ],
  ],
  [
    'Act',
    [
      [['done'], 'Done (archive)'],
      [['snooze'], 'Snooze'],
      [['delete'], 'Delete'],
      [['star'], 'Star'],
      [['read'], 'Mark read / unread'],
      [['mute'], 'Mute / unmute'],
      [['move'], 'Move to folder'],
      [['spam'], 'Spam'],
      [['unsubscribe'], 'Unsubscribe'],
      [['undo'], 'Undo'],
      [['print'], 'Print, reading'],
      [['compose'], 'Compose'],
      [['compose-window'], 'Compose in its own window, in the Mac app'],
      [['reply', 'reply-all', 'forward'], 'Reply / reply all / forward'],
      ['⌘↵', 'Send'],
      ['⌘⇧↵', 'Send later'],
      ['⌘⇧H', 'Remind me if nobody answers'],
      ['⌘⇧S', 'Send signed / unsigned'],
      ['⌘⇧O', 'Open the draft in its own window, in the Mac app'],
    ],
  ],
  [
    'Write',
    [
      ['⌘B / ⌘I', 'Bold / italic'],
      ['⌘K, in a message', 'Link'],
      ['⌘⇧8 / ⌘⇧7', 'Bullets / numbers'],
      ['⌘⇧9', 'Quote'],
      ['Paste an image', 'In the text'],
      [';', 'Snippet or template'],
    ],
  ],
  [
    'Calendar',
    [
      [['calendar-back', 'calendar-ahead'], 'Back / ahead'],
      [['calendar-today'], 'Today'],
      [['calendar-next', 'calendar-previous'], 'Next / previous event, also ↓ / ↑'],
      [['calendar-open', 'calendar-close'], 'Open / close an event, also ↵ / Esc'],
      [['calendar-day', 'calendar-week', 'calendar-agenda'], 'Day / week / agenda'],
    ],
  ],
  [
    'Go to',
    [
      [['calendar'], 'Calendar'],
      [['inbox'], 'Inbox'],
      [['go-starred'], 'Starred'],
      [['go-sent'], 'Sent'],
      [['go-drafts'], 'Drafts'],
      [['go-snoozed'], 'Snoozed'],
      [['go-archive'], 'Done'],
      [['go-all'], 'All mail'],
      [['go-spam'], 'Spam'],
      [['go-trash'], 'Trash'],
      [['contacts'], 'People'],
    ],
  ],
  [
    'Search for',
    [
      ['from:anna', 'From, also to: cc: subject:'],
      ['"two words"', 'Exactly that'],
      ['has:attachment', 'With files'],
      ['is:unread', 'Also is:read, is:starred'],
      ['before:2026-10-01', 'Also after:, 1.10.2026'],
      ['older_than:2w', 'Also newer_than: 3d 6m 1y'],
      ['in:sent', 'Only there; in:anywhere for all'],
      ['-from:anna', 'Leaves those out'],
      ['anna OR ben', 'Either'],
    ],
  ],
]

/** "G I" as the sheet says it: "G then I". */
export const spoken = (key: string) => key.replace(' ', ' then ')

/**
 * The keys a line shows, or nothing when none of its shortcuts has one. Several shortcuts show their first keys, as
 * "J / K"; one alone shows all of its own, as "# or ⌘⌫".
 */
function keysOf(keymap: Keymap, ids: string[]): string {
  if (ids.length === 1) return (keymap[ids[0]] ?? []).map(spoken).join(' or ')
  return ids
    .map((id) => keymap[id]?.[0])
    .filter((key) => key !== undefined)
    .map(spoken)
    .join(' / ')
}

/** Every key, as it is now; ⌘, and Shortcuts in Settings change them. */
export function Shortcuts({ onClose, onChange }: { onClose: () => void; onChange?: () => void }) {
  const keymap = useContext(Keys)
  return (
    <div className="scrim" onMouseDown={onClose}>
      <div className="sheet shortcuts" onMouseDown={(e) => e.stopPropagation()}>
        <h2>Keyboard shortcuts</h2>
        {onChange && (
          <button className="ghost change-keys" onClick={onChange}>
            Change shortcuts
          </button>
        )}
        <div className="columns">
          {GROUPS.map(([title, lines]) => (
            <section key={title}>
              <h3>{title}</h3>
              {lines.map(([ids, label]) => {
                const key = typeof ids === 'string' ? ids : keysOf(keymap, ids)
                return (
                  key && (
                    <div key={label} className="shortcut">
                      <kbd>{key}</kbd>
                      <span>{label}</span>
                    </div>
                  )
                )
              })}
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
