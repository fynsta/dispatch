import { Fragment } from 'react'
import { t } from '../i18n'

type Block = { list?: 'ul' | 'ol'; lines: string[] }
type Citing = { count: number; onCite: (n: number) => void }

function blocksOf(text: string) {
  const blocks: Block[] = []
  for (const line of text.split('\n')) {
    const item = line.match(/^\s*(?:([-*•+])|\d+[.)])\s+(.*)$/)
    const list = item ? (item[1] ? 'ul' : 'ol') : undefined
    const last = blocks.at(-1)
    const plain = line.replace(/^#+\s+(.*)$/, '**$1**')
    if (!line.trim()) blocks.push({ lines: [] })
    else if (list) last?.list === list ? last.lines.push(item![2]) : blocks.push({ list, lines: [item![2]] })
    else if (last && !last.list && last.lines.length) last.lines.push(plain)
    else blocks.push({ lines: [plain] })
  }
  return blocks.filter((b) => b.lines.length)
}

function CitedLine({ text, count, onCite }: Citing & { text: string }) {
  return (
    <>
      {text.split(/(\[\d+\]|\*\*[^*\n]+(?:\*\*|$)|`[^`\n]+`)/).map((piece, i) => {
        const n = Number(piece.match(/^\[(\d+)\]$/)?.[1])
        if (n >= 1 && n <= count)
          return (
            <button key={i} className="cite" onClick={() => onCite(n - 1)} title={t('Open result {n}', { n })}>
              {n}
            </button>
          )
        if (/^\*\*.+/.test(piece)) return <strong key={i}>{piece.slice(2).replace(/\*\*$/, '')}</strong>
        if (/^`.+`$/.test(piece)) return <code key={i}>{piece.slice(1, -1)}</code>
        return piece
      })}
    </>
  )
}

export function AnswerText({ text, ...citing }: Citing & { text: string }) {
  return (
    <>
      {blocksOf(text).map(({ list: List, lines }, i) =>
        List ? (
          <List key={i}>
            {lines.map((line, j) => (
              <li key={j}>
                <CitedLine text={line} {...citing} />
              </li>
            ))}
          </List>
        ) : (
          <p key={i}>
            {lines.map((line, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                <CitedLine text={line} {...citing} />
              </Fragment>
            ))}
          </p>
        ),
      )}
    </>
  )
}
