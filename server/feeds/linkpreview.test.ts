import { createServer } from 'node:http'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { standIn } from '../../test/stand-in.ts'
import * as http from '../net/http.ts'
import { mayLoad, preview } from './linkpreview.ts'

vi.mock('../net/http.ts', { spy: true })

const page = (head: string, url = 'https://www.example.org/post') => ({ body: `<!doctype html><html><head>${head}</head><body><p>Text</p></body></html>`, url, moved: null, keep: 0, etag: null, lastModified: null })

describe('a link that may be loaded for its preview', () => {
  it('is a web page', () => {
    expect(mayLoad('https://en.wikipedia.org/wiki/Rhine')).toBe(true)
    expect(mayLoad('https://github.com/northwind/app/pull/212')).toBe(true)
    expect(mayLoad('mailto:anna@example.org')).toBe(false)
    expect(mayLoad('https://anna:secret@example.org/')).toBe(false)
    expect(mayLoad('not a link')).toBe(false)
  })

  it('isn’t one through a click tracker, which would count it as clicked', () => {
    expect(mayLoad('https://u1234.ct.sendgrid.net/ls/click?upn=abc')).toBe(false)
    expect(mayLoad('https://northwind.us9.list-manage.com/track/click?u=1')).toBe(false)
  })
})

describe('a link’s preview', () => {
  beforeEach(() => vi.resetAllMocks())

  it('is what the page says of itself for sharing: its title, description, picture and site', async () => {
    standIn(http, {
      get: async () =>
        page(
          '<title>Ignored</title><meta property="og:title" content="The Rhine, river by river"><meta property="og:description" content="From the Alps to the North Sea."><meta property="og:image" content="/pictures/rhine.jpg"><meta property="og:site_name" content="River Notes"><link rel="icon" href="/icon.png">',
        ),
    })
    expect(await preview('https://example.org/rhine-og')).toEqual({
      title: 'The Rhine, river by river',
      description: 'From the Alps to the North Sea.',
      image: 'https://www.example.org/pictures/rhine.jpg',
      site: 'River Notes',
      icon: 'https://www.example.org/icon.png',
    })
  })

  it('falls back on the page’s title, description and site, where it says nothing for sharing', async () => {
    standIn(http, { get: async () => page('<title> Opening hours </title><meta name="description" content="When the shop is open.">') })
    expect(await preview('https://example.org/hours')).toEqual({ title: 'Opening hours', description: 'When the shop is open.', image: null, site: 'example.org', icon: 'https://www.example.org/favicon.ico' })
  })

  it('is a Wikipedia article’s opening and picture, as Wikipedia sums it up', async () => {
    standIn(http, {
      get: async (url: string) => ({ ...page(''), url, body: JSON.stringify({ title: 'Rhine', extract: 'The Rhine is one of the major rivers in Europe.', thumbnail: { source: 'https://upload.wikimedia.org/rhine.jpg' } }) }),
    })
    expect(await preview('https://en.wikipedia.org/wiki/Rhine#Course')).toEqual({
      title: 'Rhine',
      description: 'The Rhine is one of the major rivers in Europe.',
      image: 'https://upload.wikimedia.org/rhine.jpg',
      site: 'Wikipedia',
      icon: 'https://en.wikipedia.org/favicon.ico',
    })
    expect(vi.mocked(http.get).mock.calls[0][0]).toBe('https://en.wikipedia.org/api/rest_v1/page/summary/Rhine')
  })

  it('names no picture or icon inside the user’s network, which the window would load', async () => {
    standIn(http, { get: async () => page('<title>Router</title><meta property="og:image" content="http://192.168.1.1/reboot"><link rel="icon" href="http://localhost:8080/delete">') })
    expect(await preview('https://example.org/router')).toMatchObject({ title: 'Router', image: null, icon: null })
  })

  it('is none for a page without a title, or one that couldn’t be loaded', async () => {
    standIn(http, { get: async () => page('') })
    expect(await preview('https://example.org/untitled')).toBeNull()
    standIn(http, { get: async () => Promise.reject(new Error('example.org answered 404.')) })
    expect(await preview('https://example.org/gone')).toBeNull()
  })

  it('never loads a link through a click tracker', async () => {
    expect(await preview('https://u1234.ct.sendgrid.net/ls/click?upn=abc')).toBeNull()
    expect(http.get).not.toHaveBeenCalled()
  })

  it('never reaches into the user’s network, as to a router or this Mac', async () => {
    const asked: string[] = []
    const inside = createServer((req, res) => (asked.push(req.url!), res.end('<title>Router</title>')))
    await new Promise<void>((resolve) => inside.listen(0, '127.0.0.1', resolve))
    const { port } = inside.address() as { port: number }
    try {
      expect(await preview(`http://127.0.0.1:${port}/reboot`)).toBeNull()
      expect(await preview(`http://localhost:${port}/reboot`)).toBeNull()
      expect(asked).toEqual([])
    } finally {
      inside.close()
    }
  })
})
