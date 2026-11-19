// HTML read as a document, as plain text and as Markdown: mail's, feeds', events' and websites' alike.
import { convert } from 'html-to-text'
import { parseHTML } from 'linkedom'

/** A document of an HTML fragment, such as a message's HTML, inside a body of its own. */
export const documentOf = (html: string) => parseHTML(`<!doctype html><html><body>${html}</body></html>`).document

/** The links of HTML, each its `href` (trimmed) and the element. */
export const linksIn = (html: string) => [...documentOf(html).querySelectorAll('a[href]')].map((element) => ({ href: element.getAttribute('href')!.trim(), element }))

/** Plain-text version of HTML: links with their URLs, images by alt text, quotes prefixed with `>`. */
export function htmlToText(html: string | null | undefined): string {
  try {
    return convertToText(withBreaks(html))
  } catch (error) {
    // HTML nested thousands of levels deep overflows the converter's stack; fall back to a flat tag-stripping pass.
    if (error instanceof RangeError) return flatText(html)
    throw error
  }
}

/** Turns newlines inside the pre-wrap divs that hold quoted plain text (`asHtml`) into <br> so the text conversion keeps the lines. */
const withBreaks = (html: string | null | undefined) =>
  String(html ?? '').replace(
    /(<div style="white-space:pre-wrap">)([\s\S]*?)<\/div>/g,
    (_, open, text) => `${open}${text.replace(/\r?\n$/, '').replace(/\r?\n/g, '<br>')}</div>`,
  )

/** Text of HTML too deep for `convert`: drops tags, with block elements starting new lines. */
function flatText(html: string | null | undefined) {
  return decodeEntities(
    String(html ?? '')
      .replace(/<\/?(?:br|p|div|tr|li|h[1-6]|blockquote|table|ul|ol)\b[^<>]*>/gi, '\n')
      .replace(/<[^<>]*>/g, ''),
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Plain text of HTML without converting it, for previews and search: blocks on lines of their own, spaces collapsed. */
export function textFromHtml(html: string) {
  return decodeEntities(
    html
      .replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>|<\/(?:p|div|li|h[1-6]|blockquote|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n[\s]*/g, '\n')
    .trim()
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©', reg: '®', trade: '™', laquo: '«', raquo: '»', middot: '·', bull: '•' }

export function decodeEntities(text: string) {
  return text.replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z][a-z\d]*));/gi, (whole, dec, hex, name) => {
    const code = dec ? Number(dec) : hex ? parseInt(hex, 16) : null
    if (code !== null) return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole
    return ENTITIES[name] ?? entity(name) ?? whole
  })
}

// Resolves entity names beyond ENTITIES (&eacute;, &euro;) with the HTML parser, cached per name.
const entityCache: Map<string, string | null> = new Map()
function entity(name: string) {
  if (!entityCache.has(name)) {
    const resolved = parseHTML(`<p>&${name};</p>`).document.querySelector('p')?.textContent
    entityCache.set(name, resolved && resolved !== `&${name};` ? resolved : null)
  }
  return entityCache.get(name)
}

/** Signature of an html-to-text formatter (the library ships without types): element, node walker, text builder, options. */
export type Formatter = (element: any, walk: (nodes: any[], builder: any) => void, builder: any, options: any) => void

const convertToText = (html: string) =>
  convert(html, {
    wordwrap: false,
    selectors: [
      { selector: 'a', options: { hideLinkHrefIfSameAsText: true, linkBrackets: ['<', '>'] } },
      { selector: 'img', format: 'image' },
      { selector: 'ul', options: { itemPrefix: '- ' } },
      { selector: 'h1', options: { uppercase: false } },
      { selector: 'h2', options: { uppercase: false } },
      { selector: 'h3', options: { uppercase: false } },
    ],
    formatters: ({
      image: (element, walk, builder) =>
        builder.addInline(element.attribs.alt ? `[${element.attribs.alt}]` : '[image]'),
    } as Record<string, Formatter>),
    // The signature delimiter is `-- ` (with trailing space), which the conversion trims; restored below.
  })
    // Convert no-break spaces (used for kept indentation) to plain spaces.
    .replace(/ /g, ' ')
    .replace(/^--$/gm, '-- ')

/** HTML from elsewhere (e.g. Gmail signatures) as composer Markdown: keeps bold, italics, links and web images; the rest becomes plain text. */
export function htmlToMarkdown(html: string | null | undefined): string {
  const converted: string = convert(html ?? '', {
    wordwrap: false,
    selectors: [
      { selector: 'a', format: 'markdownLink' },
      { selector: 'img', format: 'markdownImage' },
      { selector: 'b', format: 'markdownMark', options: { mark: '**' } },
      { selector: 'strong', format: 'markdownMark', options: { mark: '**' } },
      { selector: 'i', format: 'markdownMark', options: { mark: '*' } },
      { selector: 'em', format: 'markdownMark', options: { mark: '*' } },
      { selector: 'ul', options: { itemPrefix: BULLET } },
    ],
    formatters: ({
      markdownLink: (element, walk, builder) => {
        const href = element.attribs.href ?? ''
        const text = element.children.map(textOf).join('').trim()
        if (!/^(?:https?|mailto):/i.test(href) || !text) return walk(element.children, builder)
        // Percent-encode spaces and parentheses, which would end the URL early inside Markdown's (…).
        const kept = href.replace(/[\s()<>]/g, (c: string) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)
        builder.addInline(text === href || `mailto:${text}` === href ? text : `[${text}](${kept})`)
      },
      markdownImage: (element, walk, builder) => {
        if (/^https?:/i.test(element.attribs.src ?? ''))
          builder.addInline(`![${element.attribs.alt ?? ''}](${element.attribs.src})`)
      },
      // Emitted as placeholder characters so whitespace just inside a mark can be moved outside it afterwards ("**this **" wouldn't render bold).
      markdownMark: (element, walk, builder, { mark }) => {
        builder.addInline(`${OPEN}${mark}${SHUT}`, { noWordTransform: true })
        walk(element.children, builder)
        builder.addInline(`${CLOSE}${mark}${SHUT}`, { noWordTransform: true })
      },
    } as Record<string, Formatter>),
  })
  return (
    converted
      .replace(
        new RegExp(`${OPEN}(\\*+)${SHUT}(\\s*)([\\s\\S]*?)(\\s*)${CLOSE}\\1${SHUT}`, 'g'),
        (_, mark, lead, inside, trail) => (inside ? `${lead}${mark}${inside}${mark}${trail}` : `${lead}${trail}`),
      )
      // Unpaired marks are restored as written.
      .replace(new RegExp(`[${OPEN}${CLOSE}](\\*+)${SHUT}`, 'g'), '$1')
      // Escape lines that start like a list, quote or heading so they stay plain text, as they were in the HTML.
      .replace(/^( {0,3})(?=>|#{1,3}[ \t]|[-+*](?:\s|$))/gm, '$1\\')
      .replace(/^( *\d{1,9})(?=[.)](?:\s|$))/gm, '$1\\')
      .replaceAll(BULLET, '- ')
      .trim()
  )
}

/**
 * Notes that may be HTML, such as an event's from Google or Outlook, as composer Markdown, without their pictures,
 * which notes never show (NotesEditor). Google's iCalendar adds Meet's block as text after notes written as HTML, so
 * that is kept as it is.
 */
export function notesMarkdown(notes: string) {
  const at = notes.search(/^-::~/m)
  const [html, text] = at < 0 ? [notes, ''] : [notes.slice(0, at), notes.slice(at)]
  const { body } = documentOf(html)
  // Text with a "<" in it, as "<3" or "<laptop>", reads as markup too; only these elements make it HTML.
  if (!body.querySelector('br, p, div, span, b, i, u, strong, em, a, ul, ol, li, table')) return notes
  for (const picture of body.querySelectorAll('img')) picture.remove()
  return [htmlToMarkdown(body.innerHTML), text].filter(Boolean).join('\n\n')
}

// Private-use placeholder characters handed to html-to-text; real mail doesn't contain them.
const OPEN = '\uE000'
const CLOSE = '\uE001'
const SHUT = '\uE002'
const BULLET = '\uE003'

const textOf: (node: any) => string = (node): string => (node.type === 'text' ? node.data : (node.children ?? []).map(textOf).join(''))
