import { languagesOf, wordsFor } from '../../../server/mail/languages.ts'
import { forwardedStart } from '../../../server/mail/quoting.ts'

/**
 * What the user wrote themselves: the text above the signature (after `-- `) and above a forwarded message, without
 * lines quoted with `>` or the line that introduces them, and without the Markdown of images put in the text.
 */
export function ownText(text: string) {
  const lines = text.split('\n')
  const forward = forwardedStart(text)
  const aboveForward = forward < 0 ? text : text.slice(0, forward)
  const end = lines.findIndex((line) => /^--\s*$/.test(line))
  const above = aboveForward.split('\n').slice(0, end < 0 ? undefined : end)
  const quoted = (line?: string) => line?.trimStart().startsWith('>')
  return above
    .filter(
      (line, i) =>
        !quoted(line) && !(line.trim().endsWith(':') && quoted(above.slice(i + 1).find((next) => next.trim()))),
    )
    .join('\n')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
}

/** Whether what the user wrote says something is attached. */
export const mentionsAttachment = (text: string) => {
  const own = ownText(text)
  return wordsFor('attachment', languagesOf({ text: own })).test(own)
}
