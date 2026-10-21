const GROUPS: [string, [string, string][]][] = [
  [
    'Move around',
    [
      ['J / K', 'Next / previous'],
      ['Enter', 'Open'],
      ['U / Esc', 'Back to the list'],
      ['Tab / ⇧Tab', 'Next / previous inbox'],
      ['N / P', 'Next / previous message, reading'],
      ['Space / ⇧Space', 'Page down / up, reading'],
      ['O', 'Open or fold all, reading'],
      ['/', 'Search'],
      ['⌘K', 'Commands and folders'],
      ['⌃⌘S', 'Show / hide the sidebar'],
      ['I', 'Show / hide the person panel, reading'],
      ['[ / ]', 'Previous / next person, reading'],
      ['⇧I', 'Into the person panel, and out'],
      ['0', 'Show / hide the day'],
      ['.', 'What to do with the person shown, reading or in People'],
      ['⌘,', 'Settings'],
    ],
  ],
  [
    'Act',
    [
      ['E', 'Done (archive)'],
      ['H', 'Snooze'],
      ['#', 'Delete'],
      ['S', 'Star'],
      ['⇧U', 'Mark read / unread'],
      ['⇧M', 'Mute / unmute'],
      ['⌘U', 'Unsubscribe'],
      ['⌘P', 'Print, reading'],
      ['C', 'Compose'],
      ['R / A / F', 'Reply / reply all / forward'],
      ['⌘↵', 'Send'],
      ['⌘⇧↵', 'Send later'],
      ['⌘⇧H', 'Remind me if nobody answers'],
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
      [';', 'Snippet'],
    ],
  ],
  [
    'Calendar',
    [
      ['← / →', 'Back / ahead'],
      ['T', 'Today'],
      ['J / K or ↓ / ↑', 'Next / previous event'],
      ['Enter / Esc', 'Open / close an event'],
      ['⌘1 / ⌘2 / ⌘3', 'Day / week / agenda'],
    ],
  ],
  [
    'Go to',
    [
      ['G then C', 'Calendar'],
      ['G then I', 'Inbox'],
      ['G then S', 'Starred'],
      ['G then T', 'Sent'],
      ['G then D', 'Drafts'],
      ['G then H', 'Snoozed'],
      ['G then E', 'Done'],
      ['G then !', 'Spam'],
      ['G then #', 'Trash'],
      ['G then P', 'People'],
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
    ],
  ],
]

export function Shortcuts({ onClose }: { onClose: () => void }) {
  return (
    <div className="scrim" onMouseDown={onClose}>
      <div className="sheet shortcuts" onMouseDown={(e) => e.stopPropagation()}>
        <h2>Keyboard shortcuts</h2>
        <div className="columns">
          {GROUPS.map(([title, keys]) => (
            <section key={title}>
              <h3>{title}</h3>
              {keys.map(([key, label]) => (
                <div key={key} className="shortcut">
                  <kbd>{key}</kbd>
                  <span>{label}</span>
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
