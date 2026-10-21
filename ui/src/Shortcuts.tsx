const GROUPS: [string, [string, string][]][] = [
  [
    'Move around',
    [
      ['J / K', 'Next / previous'],
      ['Enter', 'Open'],
      ['U / Esc', 'Back to the list'],
      ['/', 'Search'],
      ['⌘K', 'Commands and folders'],
    ],
  ],
  [
    'Act',
    [
      ['E', 'Done (archive)'],
      ['#', 'Delete'],
      ['S', 'Star'],
      ['⇧U', 'Mark read / unread'],
      ['C', 'Compose'],
      ['R / A / F', 'Reply / reply all / forward'],
      ['⌘↵', 'Send'],
    ],
  ],
  [
    'Go to',
    [
      ['G then I', 'Inbox'],
      ['G then S', 'Starred'],
      ['G then T', 'Sent'],
      ['G then D', 'Drafts'],
      ['G then E', 'Done'],
      ['G then !', 'Spam'],
      ['G then #', 'Trash'],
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
