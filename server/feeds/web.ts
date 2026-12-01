import { get, type Options } from '../net/http.ts'

export const READER = 'Dispatch (feed reader; +https://dispatch.fynnstarke.com)'

const FEED_TYPES = 'application/rss+xml, application/atom+xml, application/feed+json, application/xml;q=0.9, text/xml;q=0.9, text/html;q=0.5, */*;q=0.1'
const PAGE_TYPES = 'text/html, application/xhtml+xml;q=0.9, */*;q=0.1'

export const getFeed = (url: string, options: Options = {}) => get(url, { agent: READER, accept: FEED_TYPES, ...options })
export const getPage = (url: string, options: Options = {}) => get(url, { agent: READER, accept: PAGE_TYPES, ...options })
