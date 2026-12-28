import { compile, convert } from 'html-to-text'
import { Parser } from 'htmlparser2'
import { parseHTML } from 'linkedom'
import { webUrl } from '../net/hosts.ts'
import { addressOf } from './anchors.ts'

export function parseHtml(html: string) {
  const { document } = parseHTML(html)
  for (const element of document.querySelectorAll('*'))
    for (const { name, value } of [...element.attributes])
      if (name !== name.toLowerCase()) {
        element.removeAttribute(name)
        element.setAttribute(name.toLowerCase(), value)
      }
  return document
}

export const parseHtmlFragment = (html: string) => parseHtml(`<!doctype html><html><body>${html}</body></html>`)

const NOWHERE = new URL('http://nowhere.invalid/')

export function linksIn(html: string) {
  const document = parseHtmlFragment(html)
  const base = webUrl(document.querySelector('base[href]')?.getAttribute('href'), NOWHERE.href) ?? NOWHERE
  return [...document.querySelectorAll('a, area')].flatMap((element) => {
    const href = addressOf(element, base.href)
    return href && new URL(href).host !== NOWHERE.host ? [{ href, element }] : []
  })
}

const DEEPEST_CONVERTED = 1000

const unlessTooDeep = (html: string, toText: (html: string) => string) => (deepestNesting(html) > DEEPEST_CONVERTED ? stripTags(html) : toText(html))

export const htmlToText = (html: string | null | undefined): string => unlessTooDeep(String(html ?? ''), (html) => convertToText(preWrapLinesAsBreaks(html)))

export const writtenToText = (html: string): string =>
  unlessTooDeep(html, (html) => convertToText(html, [{ selector: 'table', format: 'dataTable', options: { uppercaseHeaderCells: false } }]))

const convertToWords = compile({
  wordwrap: false,
  selectors: [
    { selector: 'a', options: { ignoreHref: true } },
    { selector: 'img', format: 'skip' },
    { selector: 'style', format: 'skip' },
    { selector: 'td', format: 'block' },
    { selector: 'th', format: 'block' },
  ],
})

export const wordsOfHtml = (html: string): string => unlessTooDeep(html, convertToWords)

function deepestNesting(html: string) {
  let depth = 0
  let deepest = 0
  new Parser({ onopentag: () => (deepest = Math.max(deepest, ++depth)), onclosetag: () => depth-- }).end(html)
  return deepest
}

const preWrapLinesAsBreaks = (html: string) =>
  html.replace(/(<div style="white-space:pre-wrap">)([\s\S]*?)<\/div>/g, (_, open, text) => `${open}${text.replace(/\r?\n$/, '').replace(/\r?\n/g, '<br>')}</div>`)

const ENDS_A_LINE = new Set(['br', 'p', 'div', 'tr', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'table', 'ul', 'ol'])
const CELLS = new Set(['td', 'th'])
const UNREAD = new Set(['script', 'style', 'head'])

export function stripTags(html: string) {
  let text = ''
  let unread = 0
  const between = (name: string) => (text += ENDS_A_LINE.has(name) ? '\n' : CELLS.has(name) ? ' ' : '')
  new Parser({
    onopentag: (name) => (UNREAD.has(name) && unread++, between(name)),
    onclosetag: (name, implied) => (UNREAD.has(name) && unread--, implied || between(name)),
    ontext: (chunk) => void (unread || (text += chunk)),
  }).end(html)
  return text
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function decodeEntities(text: string) {
  let decoded = ''
  new Parser({ ontext: (chunk) => void (decoded += chunk) }).end(text.replaceAll('<', '&lt;'))
  return decoded
}

export type Formatter = (element: any, walk: (nodes: any[], builder: any) => void, builder: any, options: any) => void

const convertToText = (html: string, tables: { selector: string; format: string; options: object }[] = []) =>
  convert(html, {
    wordwrap: false,
    selectors: [
      { selector: 'a', options: { hideLinkHrefIfSameAsText: true, linkBrackets: ['<', '>'] } },
      { selector: 'img', format: 'image' },
      { selector: 'ul', options: { itemPrefix: '- ' } },
      { selector: 'h1', options: { uppercase: false } },
      { selector: 'h2', options: { uppercase: false } },
      { selector: 'h3', options: { uppercase: false } },
      ...tables,
    ],
    formatters: ({
      image: (element, walk, builder) =>
        builder.addInline(element.attribs.alt ? `[${element.attribs.alt}]` : '[image]'),
    } as Record<string, Formatter>),
  })
    .replace(/ /g, ' ')
    .replace(/^--$/gm, '-- ')
