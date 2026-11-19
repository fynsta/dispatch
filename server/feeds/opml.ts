// OPML, the file feed readers list their feeds in, read and written.
import { XMLParser } from 'fast-xml-parser'
import { escapeHtml as escape } from '../text/escape.ts'
import { t } from '../text/words.ts'
import { absolute, type Parsed } from './rss.ts'

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', htmlEntities: true, isArray: (name: string) => name === 'outline' })

/**
 * The feeds an OPML file lists at any depth, each URL once, each in the top-level folder it is in; and those folders,
 * including folders without feeds.
 */
export function readOpml(text: string) {
  let doc
  try {
    doc = parser.parse(text.replace(/^﻿/, ''))
  } catch {
    throw new Error(t('That is not an OPML file.'))
  }
  if (!doc.opml?.body) throw new Error(t('That is not an OPML file.'))
  const found: Map<string, { url: string; title: string; folder: string | null }> = new Map()
  // OPML titles are plain text, unlike the HTML some feeds use.
  const titleOf = (outline: Parsed) => String(outline['@title'] ?? outline['@text'] ?? '').replace(/\s+/g, ' ').trim()
  // An outline without a feed URL is a folder; nested folders flatten into the outermost, since only one level is kept.
  const folders: Set<string> = new Set()
  const walk = (outlines: Parsed[] = [], folder: string | null = null) => {
    for (const outline of outlines) {
      // An outline with an xmlUrl is a feed even when the URL can't be followed: it stays as written so that
      // subscribing reports the error, instead of being mistaken for a folder.
      const given = String(outline['@xmlUrl'] ?? outline['@xmlurl'] ?? '').trim()
      const url = given ? (absolute(given.replace(/^feed:(?=https?:\/\/)/i, '').replace(/^feed:(\/\/)?/i, 'https://')) ?? given) : null
      if (url && !found.has(url)) found.set(url, { url, title: titleOf(outline), folder })
      const name = url ? null : titleOf(outline) || null
      if (!folder && name && !outline['@type']) folders.add(name)
      walk(outline.outline, folder ?? name)
    }
  }
  walk(doc.opml.body.outline)
  return { feeds: [...found.values()], folders: [...folders] }
}

export type Listed = { url: string; title: string; siteUrl?: string | null; folder?: string | null }

/**
 * OPML for `feeds`, with each folder an outline around its feeds; each of `folders` that has no feed becomes an empty
 * outline.
 */
export function toOpml(feeds: Listed[], now: Date = new Date(), folders: string[] = []) {
  const outline = (f: Listed, indent: string) => `${indent}<outline type="rss" text="${escape(f.title)}" title="${escape(f.title)}" xmlUrl="${escape(f.url)}"${f.siteUrl ? ` htmlUrl="${escape(f.siteUrl)}"` : ''}/>`
  const named = [...new Set([...(feeds.map((f) => f.folder).filter(Boolean) as string[]), ...folders])]
  const outlines = [
    ...named.flatMap((folder) => [
      `    <outline text="${escape(folder)}" title="${escape(folder)}">`,
      ...feeds.filter((f) => f.folder === folder).map((f) => outline(f, '      ')),
      '    </outline>',
    ]),
    ...feeds.filter((f) => !f.folder).map((f) => outline(f, '    ')),
  ]
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    `  <head><title>Feeds in Dispatch</title><dateCreated>${now.toUTCString()}</dateCreated></head>`,
    '  <body>',
    ...outlines,
    '  </body>',
    '</opml>',
    '',
  ].join('\n')
}
