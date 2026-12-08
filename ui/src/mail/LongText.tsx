import { size } from '../../../server/text/sizes.ts'
import { locale, t } from '../i18n'

const MAX_SHOWN_CHARS = 500_000

const bytesOf = (text: string) => new TextEncoder().encode(text).length

export function LongText({ text, more, className }: { text: string; more: (size: string) => string; className?: string }) {
  return <pre className={className}>{text.length > MAX_SHOWN_CHARS ? `${text.slice(0, MAX_SHOWN_CHARS)}\n\n${more(size(bytesOf(text.slice(MAX_SHOWN_CHARS)), { t, locale }))}` : text}</pre>
}
