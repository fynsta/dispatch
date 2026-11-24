export const URL_PATTERN = String.raw`https?:\/\/(?:\([^\s<>"“”()]*\)|[^\s<>"“”()])*(?:\([^\s<>"“”()]*\)|[^\s<>"“”.,;:!?()\]'’])`

export const urlsIn = (text: string) => [...text.matchAll(new RegExp(URL_PATTERN, 'g'))].map((match) => match[0])

export function linkableTexts(doc: Document) {
  const walker = doc.createTreeWalker(doc.body, 4 )
  const texts: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode())
    if (/https?:\/\//.test(node.nodeValue!) && !node.parentElement?.closest('a, button, textarea, select, script, style, title, [contenteditable]')) texts.push(node as Text)
  return texts
}
