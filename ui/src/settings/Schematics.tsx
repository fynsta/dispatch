import type { ReactNode } from 'react'

/**
 * Small drawings of what a setting does, for Settings → Appearance to show above each of its choices: where mail opens,
 * how a conversation's messages are laid out, and how the list shows conversations. In the app's colours, light and dark
 * (`.schematic` in styles.css): the window, the parts of it, lines of text, and in the accent what the choice is about.
 */

const W = 112
const H = 72

function Frame({ children }: { children: ReactNode }) {
  return (
    <svg className="schematic" viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden>
      <rect className="window" x="0.5" y="0.5" width={W - 1} height={H - 1} rx="6" />
      {children}
    </svg>
  )
}

/** Lines of text from `x`, `y` down, `width` wide, each a little shorter. */
const Text = ({ x, y, width, lines = 2, accent = false }: { x: number; y: number; width: number; lines?: number; accent?: boolean }) => (
  <>
    {Array.from({ length: lines }, (_, i) => (
      <rect key={i} className={accent && i === 0 ? 'accent' : 'ink'} x={x} y={y + i * 6} width={width * (i ? 0.7 : 1)} height="3" rx="1.5" />
    ))}
  </>
)

/** A list's rows, from `y` down. */
const Rows = ({ x, y, width, rows }: { x: number; y: number; width: number; rows: number }) => (
  <>
    {Array.from({ length: rows }, (_, i) => (
      <Text key={i} x={x} y={y + i * 12} width={width} />
    ))}
  </>
)

/** Where a conversation opens: in place of the list, to its right, or below it. */
export function OpenMail({ where }: { where: 'off' | 'right' | 'below' }) {
  return (
    <Frame>
      <rect className="pane" x="1" y="1" width="20" height={H - 2} rx="5" />
      {where === 'off' && (
        <>
          <rect className="accent soft" x="28" y="8" width="76" height="56" rx="3" />
          <Text x={34} y={14} width={50} lines={1} accent />
          <Text x={34} y={24} width={60} lines={5} />
        </>
      )}
      {where === 'right' && (
        <>
          <Rows x={27} y={10} width={26} rows={5} />
          <line className="rule" x1="58" y1="4" x2="58" y2={H - 4} />
          <rect className="accent soft" x="62" y="8" width="44" height="56" rx="3" />
          <Text x={66} y={14} width={30} lines={1} accent />
          <Text x={66} y={24} width={34} lines={5} />
        </>
      )}
      {where === 'below' && (
        <>
          <Rows x={27} y={8} width={70} rows={2} />
          <line className="rule" x1="24" y1="32" x2={W - 4} y2="32" />
          <rect className="accent soft" x="27" y="36" width="78" height="30" rx="3" />
          <Text x={31} y={41} width={40} lines={1} accent />
          <Text x={31} y={50} width={66} lines={2} />
        </>
      )}
    </Frame>
  )
}

/** A message in a conversation, at `x`, `y`: who wrote it, and its text. */
const Message = ({ x, y, width, branch = false }: { x: number; y: number; width: number; branch?: boolean }) => (
  <>
    <circle className={branch ? 'accent' : 'ink'} cx={x + 3} cy={y + 2} r="3" />
    <rect className={branch ? 'accent' : 'ink'} x={x + 9} y={y} width={width * 0.4} height="3" rx="1.5" />
    <rect className="ink faint" x={x + 9} y={y + 6} width={width - 9} height="3" rx="1.5" />
  </>
)

/**
 * A conversation that branched, laid out: by time with a line over the reply that answers an earlier message, as a tree,
 * or by time in lanes.
 */
export function ConversationLayout({ layout }: { layout: 'time' | 'tree' | 'lanes' }) {
  // Four messages: the first, a reply, the reply to that, and a reply to the first: the branch.
  const ys = [8, 22, 36, 54]
  return (
    <Frame>
      {layout === 'time' && (
        <>
          <Message x={10} y={ys[0]} width={88} />
          <Message x={10} y={ys[1]} width={88} />
          <Message x={10} y={ys[2]} width={88} />
          <path className="accent-line" d={`M12 ${ys[3] - 7} v4 h6`} />
          <rect className="accent" x="21" y={ys[3] - 6} width="34" height="3" rx="1.5" />
          <Message x={10} y={ys[3]} width={88} branch />
        </>
      )}
      {layout === 'tree' && (
        <>
          <Message x={8} y={ys[0]} width={92} />
          <line className="rule" x1="17" y1="17" x2="17" y2="62" />
          <Message x={22} y={ys[1]} width={78} />
          <line className="rule" x1="31" y1="31" x2="31" y2="44" />
          <Message x={36} y={ys[2]} width={64} />
          <Message x={22} y={ys[3]} width={78} branch />
        </>
      )}
      {layout === 'lanes' && (
        <>
          <line className="rule thick" x1="8" y1="6" x2="8" y2="48" />
          <Message x={14} y={ys[0]} width={86} />
          <Message x={14} y={ys[1]} width={86} />
          <Message x={14} y={ys[2]} width={86} />
          <line className="accent-line thick" x1="20" y1="51" x2="20" y2="66" />
          <Message x={26} y={ys[3]} width={74} branch />
        </>
      )}
    </Frame>
  )
}

/** Conversations in the list: a row each, the newest of each branch under it; or each with its messages below it. */
export function Listing({ listing }: { listing: 'row' | 'messages' }) {
  return (
    <Frame>
      {listing === 'row' ? (
        <>
          <rect className="accent soft" x="6" y="6" width="100" height="26" rx="3" />
          <Text x={11} y={10} width={60} lines={1} accent />
          <Text x={11} y={17} width={80} lines={1} />
          <Text x={11} y={24} width={70} lines={1} />
          <Rows x={11} y={40} width={80} rows={2} />
        </>
      ) : (
        <>
          <Text x={10} y={8} width={70} lines={1} accent />
          <line className="rule" x1="12" y1="15" x2="12" y2="44" />
          {[16, 26, 36].map((y) => (
            <Text key={y} x={18} y={y} width={70} lines={2} />
          ))}
          <Rows x={10} y={50} width={80} rows={2} />
        </>
      )}
    </Frame>
  )
}
