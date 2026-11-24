import { languagesOf, wordsFor } from '../../../server/text/languages.ts'
import { forwardedStart } from '../../../server/mail/quoting.ts'
import { PICTURES } from '../../../server/mail/markdown.ts'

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
    .replace(PICTURES, '')
}

export const mentionsAttachment = (text: string) => {
  const own = ownText(text)
  return wordsFor('attachment', languagesOf({ text: own })).test(own)
}
