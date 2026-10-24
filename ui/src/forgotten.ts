/**
 * The words that say a message comes with a file, in English and German. One place for all of them: the composer asks
 * before sending when the text written mentions one of these and nothing is attached.
 */
export const ATTACHMENT_WORDS = [
  // English: attach, attached, attaching, attachment(s), I've attached, see attached, enclosed, enclosure.
  'attach(?:ed|es|ing|ments?)?',
  'enclos(?:ed|ing|ures?)',
  // German: anbei, im Anhang, Anhänge, angehängt, anhängen, beigefügt, beiliegend, in der Anlage, als Anlage.
  'anbei',
  'anh[äa]ng(?:e|en|s)?',
  'angeh[äa]ngt(?:e|en)?',
  'beigef[üu]gt(?:e|en)?',
  'beiliegend(?:e|en)?',
  '(?:in der|als|siehe|laut) anlagen?',
  'anlagen?:',
]

const mention = new RegExp(`(?<![\\p{L}\\p{N}])(?:${ATTACHMENT_WORDS.join('|')})(?![\\p{L}\\p{N}])`, 'iu')

/**
 * What the user wrote themselves: the text above the signature (after `-- `) and above a forwarded message, without
 * lines quoted with `>` or the line that introduces them, and without the Markdown of images put in the text.
 */
export function ownText(text: string) {
  const lines = text.split('\n')
  const end = lines.findIndex((line) => /^--\s*$/.test(line) || /^-{3,}\s*(?:Forwarded (?:message|conversation)|Weitergeleitete (?:Nachricht|Konversation))\s*-{3,}$/i.test(line.trim()))
  const above = end === -1 ? lines : lines.slice(0, end)
  const quoted = (line?: string) => line?.trimStart().startsWith('>')
  return above
    .filter((line, i) => !quoted(line) && !(line.trim().endsWith(':') && quoted(above.slice(i + 1).find((next) => next.trim()))))
    .join('\n')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
}

/** Whether what the user wrote says something is attached. */
export const mentionsAttachment = (text: string) => mention.test(ownText(text))
