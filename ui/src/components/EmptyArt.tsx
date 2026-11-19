import type { ReactNode } from 'react'

/** What a list is empty of; each kind has a small drawing in the welcome screen's style. */
export type EmptyKind = 'inbox' | 'drafts' | 'sent' | 'done' | 'spam' | 'trash' | 'snoozed' | 'starred' | 'folder' | 'search' | 'people' | 'calendar' | 'tasks'

/** Drawing kind for a folder role; custom and unknown folders get the open folder. */
export const emptyKindOf = (role: string | null | undefined): EmptyKind => ({ inbox: 'inbox', sent: 'sent', drafts: 'drafts', archive: 'done', spam: 'spam', trash: 'trash', snoozed: 'snoozed', starred: 'starred' } as Record<string, EmptyKind>)[role ?? ''] ?? 'folder'

/** Path of a four-pointed sparkle centred on x, y; r is the distance to each point. */
const sparkle = (x: number, y: number, r: number) => `M${x} ${y - r}Q${x} ${y} ${x + r} ${y}Q${x} ${y} ${x} ${y + r}Q${x} ${y} ${x - r} ${y}Q${x} ${y} ${x} ${y - r}Z`

/** Path of a five-pointed star centred on x, y with outer radius R and inner radius r. */
function star(x: number, y: number, R: number, r: number) {
  const points = Array.from({ length: 10 }, (_, i) => {
    const angle = ((-90 + i * 36) * Math.PI) / 180
    const radius = i % 2 ? r : R
    return `${(x + radius * Math.cos(angle)).toFixed(1)} ${(y + radius * Math.sin(angle)).toFixed(1)}`
  })
  return `M${points.join('L')}Z`
}

/** Sparkles that twinkle in turn; each entry is [x, y, r]. */
const Sparks = ({ at }: { at: [number, number, number][] }) => (
  <>
    {at.map(([x, y, r], i) => (
      <path key={i} className={`spark s${i % 3}`} d={sparkle(x, y, r * 1.4)} />
    ))}
  </>
)

const Ground = ({ rx = 42 }: { rx?: number }) => <ellipse className="ground" cx="80" cy="106" rx={rx} ry="6" />

const ART: Record<EmptyKind, ReactNode> = {
  // An envelope with a Dispatch stamp on its corner.
  inbox: (
    <>
      <Ground />
      <g className="float">
        <g transform="rotate(-4 80 66)">
          <rect className="paper" x="38" y="42" width="84" height="54" rx="8" />
          <path d="M42 48 80 76 118 48" />
          <path className="soft" d="M42 92 68 70M118 92 92 70" />
          <g transform="rotate(7 109 41)">
            <g className="stamp">
              <rect className="perf" x="95" y="27" width="28" height="28" rx="3" />
              <rect className="solid" x="99" y="31" width="20" height="20" rx="2" />
              <path className="check" pathLength="1" d="M103.5 41.5 107.5 45.5 114.5 36.5" />
            </g>
          </g>
        </g>
      </g>
      <Sparks at={[[26, 40, 5], [138, 74, 4], [44, 20, 3]]} />
    </>
  ),
  // A page with a few lines and a dotted one still to write, and a pencil leaning on it.
  drafts: (
    <>
      <Ground />
      <g className="float">
        <rect className="paper" x="46" y="22" width="62" height="80" rx="7" />
        <path className="soft" d="M58 42h38M58 54h38M58 66h22" />
        <path className="accent dots" d="M58 84q6-9 12 0t12 0" />
        <g transform="rotate(38 112 76)">
          <rect className="tint" x="106" y="40" width="12" height="46" rx="2" />
          <path className="accent" d="M106 50h12" />
          <path className="paper" d="M106 86h12l-6 14z" />
          <path className="solid" d="M109.2 94.4h5.6L112 100z" />
        </g>
      </g>
      <Sparks at={[[30, 36, 4], [134, 30, 3]]} />
    </>
  ),
  // A paper plane, off, with a dotted loop behind it.
  sent: (
    <>
      <Ground rx={34} />
      <path className="accent dots" d="M14 94C28 82 34 102 50 88S66 84 72 80" />
      <g className="float">
        <g transform="rotate(-8 84 62)">
          <path className="tint" d="M132 30 40 58 68 70z" />
          <path className="paper" d="M132 30 68 70 80 96z" />
        </g>
      </g>
      <Sparks at={[[134, 78, 4], [24, 40, 3]]} />
    </>
  ),
  // The archive box, tidy, with a check on its corner.
  done: (
    <>
      <Ground />
      <g className="float">
        <path className="paper" d="M42 54h76v38a8 8 0 0 1-8 8H50a8 8 0 0 1-8-8z" />
        <rect className="paper" x="34" y="32" width="92" height="22" rx="6" />
        <rect className="tint" x="64" y="66" width="32" height="9" rx="4.5" />
        <circle className="solid" cx="122" cy="34" r="12" />
        <path className="check" d="M116 34.5 120.5 39 128 29.5" />
      </g>
      <Sparks at={[[28, 44, 4], [140, 76, 3], [50, 18, 3]]} />
    </>
  ),
  // A shield with a check: nothing slipped through.
  spam: (
    <>
      <Ground rx={36} />
      <g className="float">
        <path className="paper" d="M80 20 118 34v28c0 22-17 34-38 42C59 96 42 84 42 62V34z" />
        <path className="accent bold" d="M62 60 75 73 99 47" />
      </g>
      <Sparks at={[[30, 46, 4], [132, 36, 5], [126, 84, 3]]} />
    </>
  ),
  // A bin with its lid just off, and everything shining.
  trash: (
    <>
      <Ground />
      <g className="float">
        <path className="paper" d="M48 46 54 94a8 8 0 0 0 8 7h36a8 8 0 0 0 8-7l6-48z" />
        <path className="soft" d="M68 58v30M80 58v30M92 58v30" />
        <g transform="rotate(-7 44 44)">
          <path className="paper" d="M66 44v-6a4 4 0 0 1 4-4h20a4 4 0 0 1 4 4v6" />
          <rect className="tint" x="40" y="42" width="80" height="9" rx="4.5" />
        </g>
      </g>
      <Sparks at={[[34, 34, 5], [130, 60, 4], [122, 26, 3]]} />
    </>
  ),
  // A moon, asleep.
  snoozed: (
    <>
      <Ground rx={34} />
      <g className="float">
        <path className="tint" d="M84 24a40 40 0 1 0 38 56A34 34 0 0 1 84 24z" />
        <path className="accent bold" d="M108 30h14l-14 16h14" />
        <path className="accent bold" d="M128 52h9l-9 10h9" />
      </g>
      <Sparks at={[[30, 30, 4], [24, 84, 3], [140, 96, 3]]} />
    </>
  ),
  // A star, in the star's gold.
  starred: (
    <>
      <Ground rx={34} />
      <g className="float">
        <path className="gold" d={star(80, 62, 38, 17)} />
      </g>
      <Sparks at={[[30, 36, 5], [134, 40, 4], [128, 90, 3]]} />
    </>
  ),
  // A folder, open and empty.
  folder: (
    <>
      <Ground />
      <g className="float">
        <path className="tint" d="M34 44a6 6 0 0 1 6-6h24l8 9h46a6 6 0 0 1 6 6v36a6 6 0 0 1-6 6H40a6 6 0 0 1-6-6z" />
        <path className="paper" d="M34 60a6 6 0 0 1 6-6h80a6 6 0 0 1 6 6v26a6 6 0 0 1-6 6H40a6 6 0 0 1-6-6z" transform="translate(0 4)" />
      </g>
      <Sparks at={[[28, 30, 4], [136, 36, 4], [96, 22, 3]]} />
    </>
  ),
  // A magnifying glass with a question in it, finding nothing.
  search: (
    <>
      <Ground rx={34} />
      <g className="float">
        <g transform="rotate(-6 76 62)">
          <path className="accent grip" d="M94 80 116 102" />
          <circle className="paper" cx="72" cy="56" r="28" />
          <path className="accent bold" d="M63 50a9 9 0 1 1 13 8c-3 2-4 4-4 8" />
          <circle className="solid" cx="72" cy="75" r="2.2" />
        </g>
      </g>
      <Sparks at={[[28, 34, 4], [136, 44, 3], [120, 20, 3]]} />
    </>
  ),
  // Two people, one drawn only in dashes: who is yet to write to.
  people: (
    <>
      <Ground />
      <g className="float">
        <g className="ghost">
          <circle cx="102" cy="46" r="13" />
          <path d="M80 92a22 22 0 0 1 44 0" />
        </g>
        <circle className="paper" cx="66" cy="50" r="15" />
        <path className="paper" d="M36 98a30 30 0 0 1 60 0z" />
        <circle className="solid" cx="118" cy="84" r="11" />
        <path className="check" d="M118 78.5v11M112.5 84h11" />
      </g>
      <Sparks at={[[30, 30, 4], [138, 36, 3]]} />
    </>
  ),
  // A calendar page on its rings, one day marked.
  calendar: (
    <>
      <Ground />
      <g className="float">
        <rect className="paper" x="40" y="30" width="80" height="70" rx="8" />
        <path className="tint" d="M40 38a8 8 0 0 1 8-8h64a8 8 0 0 1 8 8v12H40z" />
        <path className="accent bold" d="M60 22v14M100 22v14" />
        <path className="soft" d="M52 66h56M52 82h56M70 56v36M90 56v36" />
        <rect className="solid" x="94" y="86" width="12" height="9" rx="2" />
      </g>
      <Sparks at={[[28, 40, 4], [138, 70, 4], [128, 18, 3]]} />
    </>
  ),
  // A list with its first task ticked off and the last still to write.
  tasks: (
    <>
      <Ground />
      <g className="float">
        <rect className="paper" x="46" y="22" width="68" height="80" rx="7" />
        <g className="stamp">
          <circle className="solid" cx="60" cy="42" r="7" />
          <path className="check" pathLength="1" d="M56.5 42.5 59 45 63.5 39" />
        </g>
        <circle cx="60" cy="62" r="7" />
        <path className="soft" d="M74 42h28M74 62h28" />
        <circle className="accent" cx="60" cy="82" r="7" />
        <path className="accent dots" d="M74 82h22" />
      </g>
      <Sparks at={[[30, 36, 4], [136, 32, 3], [132, 88, 3]]} />
    </>
  ),
}

export function EmptyArt({ kind, emptied }: { kind: EmptyKind; emptied?: boolean }) {
  return (
    <svg className={emptied ? 'empty-art emptied' : 'empty-art'} viewBox="0 0 160 120" aria-hidden="true" data-kind={kind}>
      {ART[kind]}
    </svg>
  )
}

/**
 * An empty list or view: the drawing with a line of text under it, then an optional `detail` line and `action` button.
 * `emptied` marks a list the user just emptied.
 */
export function Empty({ kind, emptied, children, detail, action, className }: { kind: EmptyKind; emptied?: boolean; children: ReactNode; detail?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={className ? `empty ${className}` : 'empty'}>
      <div className="empty-body">
        <EmptyArt kind={kind} emptied={emptied} />
        <p>{children}</p>
        {detail && <p className="empty-detail">{detail}</p>}
        {action}
      </div>
    </div>
  )
}
