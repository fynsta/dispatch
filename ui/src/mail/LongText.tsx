// Characters shown on screen; past them a text slows the window down.
const SHOWN = 500_000

/** A text as written, cut after SHOWN characters with `more` saying how many KB were left out. */
export function LongText({ text, more, className }: { text: string; more: (kb: number) => string; className?: string }) {
  return <pre className={className}>{text.length > SHOWN ? `${text.slice(0, SHOWN)}\n\n${more(Math.round((text.length - SHOWN) / 1024))}` : text}</pre>
}
