import { isProbablyReaderable, Readability } from '@mozilla/readability'
import { parseHtml, parseHtmlFragment, stripTags } from '../text/html.ts'
import { absolute, srcset } from './pages.ts'

const resolved = (address: string, base: string | null) => absolute(address, base ?? undefined) ?? address

export function readArticle(page: string, url: string) {
  // A page with too little to read (Daring Fireball's linked posts) has no article; Readability would return the whole page.
  if (!readable(page)) return null
  const article = new Readability(parseHtml(page)).parse()
  if (!article?.content) return null
  const content = parseHtmlFragment(article.content)
  const absolute = (value: string) => resolved(value, url)
  for (const [selector, name] of [['a[href]', 'href'], ['img[src]', 'src'], ['source[src]', 'src'], ['video[poster]', 'poster']]) {
    for (const element of content.querySelectorAll(selector)) {
      const value = (element.getAttribute(name) as string)
      if (name !== 'href' || !value.startsWith('#')) element.setAttribute(name, absolute(value))
    }
  }
  for (const element of content.querySelectorAll('[srcset]')) {
    element.setAttribute('srcset', srcset((element.getAttribute('srcset') as string), absolute).map(([address, size]) => address + size).join(', '))
  }
  const html = content.body.innerHTML
  const text = stripTags(html)
  return text ? { html, text, title: article.title ?? '' } : null
}

export const readable = (html: string) => isProbablyReaderable(/<body\b/i.test(html) ? parseHtml(html) : parseHtmlFragment(html))

export function isAbout(article: { title: string; text: string }, { title, text }: { title: string; text: string }) {
  const words = (value: string) => [...new Set(value.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])]
  const feedWords = words(text)
  const byTitle = feedWords.length < SHORT_FEED_TEXT_WORDS
  const expected = (byTitle ? words(title) : feedWords).slice(0, 60)
  const found = new Set(words(byTitle ? `${article.title}\n${article.text}` : article.text))
  return expected.filter((w) => found.has(w)).length >= expected.length / 2
}
const SHORT_FEED_TEXT_WORDS = 8

export function showsMedia(article: { html: string }, item: { link: string | null; html: string | null }) {
  const sent = [...(item.html ?? '').matchAll(/<(?:img|audio|video|source)\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((m) => resolved(m[1] ?? m[2], item.link))
  return sent.every((src) => article.html.includes(src))
}
