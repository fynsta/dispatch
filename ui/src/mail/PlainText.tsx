import type { ComponentProps, MouseEvent } from 'react'
import { ForwardedText } from './forwards'
import { linkify } from './links'

const linkAt = (e: MouseEvent) => (e.target as HTMLElement).closest<HTMLAnchorElement>('a[href]')?.href

export function PlainText({
  paragraphs,
  translations,
  onLink,
  onSelection,
  onOpen,
  onHover,
  ...forwarded
}: {
  paragraphs: string[]
  translations?: (string | undefined)[]
  onLink: (url: string, x: number, y: number) => void
  onSelection: (text: string, x: number, y: number) => void
  onOpen: (url: string) => boolean
  onHover: (url: string | null, x?: number, y?: number, note?: boolean) => void
} & ComponentProps<typeof ForwardedText>) {
  return (
    <div
      className="plain"
      onContextMenu={(e) => {
        const link = linkAt(e)
        const chosen = getSelection()?.toString().trim()
        if (link) (e.preventDefault(), onLink(link, e.clientX, e.clientY))
        else if (chosen) (e.preventDefault(), onSelection(chosen, e.clientX, e.clientY))
      }}
      onClick={(e) => {
        const link = linkAt(e)
        if (link && onOpen(link)) e.preventDefault()
      }}
      onMouseMove={(e) => {
        const link = linkAt(e)
        const piece = translations && (e.target as HTMLElement).closest('[data-piece]')?.getAttribute('data-piece')
        if (link || !piece) onHover(link ?? null, e.clientX, e.clientY)
        else onHover(paragraphs[Number(piece)], e.clientX, e.clientY, true)
      }}
      onMouseLeave={() => onHover(null)}
    >
      {translations ? (
        paragraphs.map((text, i) => (
          <span key={i} data-piece={i} data-dispatch-pending={translations[i] === undefined || undefined}>
            {i > 0 && '\n\n'}
            {linkify(translations[i] ?? text)}
          </span>
        ))
      ) : (
        <ForwardedText {...forwarded} />
      )}
    </div>
  )
}
