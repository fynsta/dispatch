/**
 * RegExp source for a bare URL. It stops before trailing punctuation, curly quotes and a closing parenthesis that has
 * no opener inside the URL, as in "(see https://example.com)", but keeps balanced parentheses (Wikipedia URLs).
 */
export const URL_PATTERN = String.raw`https?:\/\/(?:\([^\s<>"“”()]*\)|[^\s<>"“”()])*(?:\([^\s<>"“”()]*\)|[^\s<>"“”.,;:!?()\]'’])`

export const urlsIn = (text: string) => [...text.matchAll(new RegExp(URL_PATTERN, 'g'))].map((match) => match[0])

/** The text nodes of an HTML mail whose URLs the reader turns into links: none inside a link, a field, a script or a style. */
export function linkableTexts(doc: Document) {
  const walker = doc.createTreeWalker(doc.body, 4 /* NodeFilter.SHOW_TEXT */)
  const texts: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode())
    if (/https?:\/\//.test(node.nodeValue!) && !node.parentElement?.closest('a, button, textarea, select, script, style, title, [contenteditable]')) texts.push(node as Text)
  return texts
}
