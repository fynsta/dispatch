import * as log from '../log.ts'
import type { Failure } from '../net/http.ts'
import { refusedForNow, unreachable } from '../net/reach.ts'
import { isAbout, readArticle, showsMedia } from './article.ts'
import { data, type ListedRow } from './store.ts'
import { getPage } from './web.ts'

const WHOLE_ARTICLE_RATIO = 1.2

type Article = NonNullable<ReturnType<typeof readArticle>>

type Outcome = 'settled' | 'failed'

const underway: Map<number, Promise<Outcome>> = new Map()

export const lacksArticle = (row: ListedRow) => Boolean(row.feed_articles && row.link && !row.article_checked)

export function fetchArticle(row: ListedRow) {
  if (!underway.has(row.uid)) underway.set(row.uid, fetchAndSave(row).finally(() => underway.delete(row.uid)))
  return underway.get(row.uid)!
}

async function fetchAndSave(row: ListedRow): Promise<Outcome> {
  try {
    const page = await getPage(row.link!, { own: row.feed_url })
    const article = readArticle(page.body, page.url)
    settle(row, article && saysMore(article, row) ? article : null)
    return 'settled'
  } catch (error) {
    log.warn('feeds: could not fetch an article', { feed: row.feed, error })
    const sentNothing = !row.html && !row.text
    if (sentNothing || mayAnswerLater(error as Failure)) return 'failed'
    settle(row, null)
    return 'settled'
  }
}

const mayAnswerLater = (error: Failure) => unreachable(error) || refusedForNow(error) || (error.status ?? 0) >= 500

const saysMore = (article: Article, row: ListedRow) => article.text.length > row.text.length * WHOLE_ARTICLE_RATIO && isAbout(article, row) && showsMedia(article, row)

function settle(row: ListedRow, article: Article | null) {
  data()
    .prepare('UPDATE items SET article = coalesce(?, article), text = coalesce(?, text), article_checked = ? WHERE uid = ?')
    .run(article?.html ?? null, article?.text ?? null, new Date().toISOString(), row.uid)
}
