// The article an item's page holds, and whether it is the item's own.
import { isProbablyReaderable, Readability } from '@mozilla/readability'
import { parseHTML } from 'linkedom'
import { documentOf, textFromHtml } from '../text/html.ts'
import { srcset } from './rss.ts'

/** `address` made absolute against `base`, or as it is when it can't be. */
function resolved(address: string, base: string | null) {
  try {
    return new URL(address, base ?? undefined).href
  } catch {
    return address
  }
}

/**
 * Extracts the article from the page at `url` without menus, sidebars and footer, as { html, text, title }; null when
 * there is none. Links and images are made absolute.
 */
export function readArticle(page: string, url: string) {
  // A page with too little to read (Daring Fireball's linked posts) has no article; Readability would return the whole page.
  if (!readable(page)) return null
  const { document } = parseHTML(page)
  const article = new Readability(document).parse()
  if (!article?.content) return null
  const content = documentOf(article.content)
  const absolute = (value: string) => resolved(value, url)
  for (const [selector, name] of [['a[href]', 'href'], ['img[src]', 'src'], ['source[src]', 'src'], ['video[poster]', 'poster']]) {
    for (const element of content.querySelectorAll(selector)) {
      // The selector matched on this attribute, so it exists.
      const value = (element.getAttribute(name) as string)
      if (name !== 'href' || !value.startsWith('#')) element.setAttribute(name, absolute(value))
    }
  }
  for (const element of content.querySelectorAll('[srcset]')) {
    element.setAttribute('srcset', srcset((element.getAttribute('srcset') as string), absolute).map(([address, size]) => address + size).join(', '))
  }
  const html = content.body.innerHTML
  const text = textFromHtml(html)
  return text ? { html, text, title: article.title ?? '' } : null
}

/** Whether a page or HTML fragment has enough text to contain an article, per Readability's isProbablyReaderable. */
export const readable = (html: string) => isProbablyReaderable(/<body\b/i.test(html) ? parseHTML(html).document : documentOf(html))

/**
 * Whether an article extracted from a page is the item's own: at least half of the words the feed sent are in the
 * article. A news aggregator page (Techmeme) holds the item in a line or two, and the extracted "article" is a list of
 * other things. When the feed sent only a few words, such as "Comments", the item's title must appear in the page's
 * title or article instead.
 */
export function isAbout(article: { title: string; text: string }, { title, text }: { title: string; text: string }) {
  const words = (value: string) => [...new Set(value.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])]
  const feedWords = words(text)
  const byTitle = feedWords.length < FEW
  const expected = (byTitle ? words(title) : feedWords).slice(0, 60)
  const found = new Set(words(byTitle ? `${article.title}\n${article.text}` : article.text))
  return expected.filter((w) => found.has(w)).length >= expected.length / 2
}
const FEW = 8

/**
 * Whether the article contains every picture, episode and video the feed sent for the item; a comic is its picture, so
 * a page without it is not the comic, and Substack's page keeps a player's buttons but not what it plays.
 */
export function showsMedia(article: { html: string }, item: { link: string | null; html: string | null }) {
  // With a null link, a relative src is kept as is.
  const sent = [...(item.html ?? '').matchAll(/<(?:img|audio|video|source)\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((m) => resolved(m[1] ?? m[2], item.link))
  return sent.every((src) => article.html.includes(src))
}
