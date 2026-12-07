import { accountColor } from '../../../server/colors.ts'
import { accountPictogram, type PictogramId } from '../../../server/accounts/pictograms.ts'
import type { Account } from '../../../server/api/accounts.js'

const circleDrawn = (clockwise: boolean) => (x: number, y: number, r: number) => {
  const sweep = Number(clockwise)
  return `M${(x - r).toFixed(2)} ${y}a${r} ${r} 0 1 ${sweep} ${2 * r} 0a${r} ${r} 0 1 ${sweep} ${-2 * r} 0z`
}
const disc = circleDrawn(true)
const hole = circleDrawn(false)

function sunRay(degrees: number) {
  const [x, y] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)]
  const at = (out: number, side: number) => `${(8 + x * out - y * side).toFixed(2)} ${(8 + y * out + x * side).toFixed(2)}`
  return `M${at(5, 0.7)}L${at(7.2, 0.7)} ${at(7.2, -0.7)} ${at(5, -0.7)}z`
}

const PATHS: Record<PictogramId, string> = {
  home: 'M8 1.5 15 7.6V15h-5v-4.5H6V15H1V7.6z',
  work: 'M1 5.5A1.5 1.5 0 0 1 2.5 4H5V3a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 11 3v1h2.5A1.5 1.5 0 0 1 15 5.5V13a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 1 13zM6.5 3v1h3V3zM1 8.3v1.2h14V8.3z',
  study: 'M8 2 .5 5.5 8 9l7.5-3.5zM3.5 7.4V11c0 1.4 2 2.5 4.5 2.5s4.5-1.1 4.5-2.5V7.4L8 9.5zM14.3 6.1v4.6h.9V5.7z',
  rocket: `M8 1c2.2 1.6 3.3 4 3.3 7v3.5H4.7V8C4.7 5 5.8 2.6 8 1z${hole(8, 6.2, 1.3)}M4.7 8.6 2.4 11v2.6l2.3-1.4zM11.3 8.6l2.3 2.4v2.6l-2.3-1.4zM6.6 12.4h2.8L8 15.5z`,
  heart: 'M8 14.5S1 10.2 1 5.6a3.5 3.5 0 0 1 7-1.4 3.5 3.5 0 0 1 7 1.4c0 4.6-7 8.9-7 8.9z',
  sun: disc(8, 8, 3) + Array.from({ length: 8 }, (_, i) => sunRay(i * 45)).join(''),
  sparkle: 'M8 1c.6 3.6 2.4 5.4 7 7-4.6 1.6-6.4 3.4-7 7-.6-3.6-2.4-5.4-7-7 4.6-1.6 6.4-3.4 7-7z',
  leaf: 'M14.5 1.5c0 7.5-3.6 11.5-8.5 11.5-1.3 0-2.4-.3-3.3-.8C2.6 6 7 1.5 14.5 1.5zM5.4 11.2l.6.6 6.1-6.1-.6-.6zM1 14.9l3.6-3.6.8.8-3.6 3.6z',
  bolt: 'M9.5 1 2.5 9.2h4.3L5.8 15l7.7-8.6H9z',
  flag: 'M2.5 1.5h1.3v13H2.5zM4.6 2.2h9.4l-2 3.4 2 3.4H4.6z',
  book: 'M1 3c2.6-.6 5-.3 6.4 1v10C6 12.8 3.6 12.5 1 13zM15 3c-2.6-.6-5-.3-6.4 1v10c1.4-1.2 3.8-1.5 6.4-1z',
  music: `M6 2.6 14 1v2.3L7.3 4.7v7.8H6zM12.7 3.6H14v7.7h-1.3z${disc(4.4, 12.6, 2.1)}${disc(11.6, 11.3, 2.1)}`,
  paw: `${disc(3.4, 6.8, 1.5)}${disc(6.1, 3.6, 1.5)}${disc(9.9, 3.6, 1.5)}${disc(12.6, 6.8, 1.5)}M8 7.6c-2.5 0-4.8 3.2-4.8 5.2 0 1.4 1.1 1.8 2.3 1.8.9 0 1.7-.5 2.5-.5s1.6.5 2.5.5c1.2 0 2.3-.4 2.3-1.8 0-2-2.3-5.2-4.8-5.2z`,
  mountain: 'M.8 14 6 4.8l2.7 4.6 1.9-2.9 4.6 7.5z',
  cup: 'M1.8 4.6h9.6v4.8A4.6 4.6 0 0 1 6.8 14h-.4a4.6 4.6 0 0 1-4.6-4.6zM12 5.6h.6a2.5 2.5 0 0 1 0 5H12V9.3h.6a1.2 1.2 0 0 0 0-2.4H12z',
  shield: 'M8 1 14 3.3v4.4c0 3.8-2.6 6.5-6 7.8-3.4-1.3-6-4-6-7.8V3.3z',
}

export function Pictogram({ id }: { id: PictogramId }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden>
      <path d={PATHS[id]} fill="currentColor" />
    </svg>
  )
}

export function AccountMark({ account, large, title }: { account: Pick<Account, 'id' | 'email' | 'color' | 'pictogram'>; large?: boolean; title?: string }) {
  return (
    <span className={large ? 'account-mark large' : 'account-mark'} style={{ color: accountColor(account) }} title={title} aria-hidden>
      <Pictogram id={accountPictogram(account)} />
    </span>
  )
}
