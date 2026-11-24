const MAX_SHOWN_CHARS = 500_000

export function LongText({ text, more, className }: { text: string; more: (kb: number) => string; className?: string }) {
  return <pre className={className}>{text.length > MAX_SHOWN_CHARS ? `${text.slice(0, MAX_SHOWN_CHARS)}\n\n${more(Math.round((text.length - MAX_SHOWN_CHARS) / 1024))}` : text}</pre>
}
