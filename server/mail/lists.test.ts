import { simpleParser } from 'mailparser'
import { describe, expect, it } from 'vitest'
import { Incoming } from '../trust/incoming.ts'
import { howToUnsubscribe, listIdOf, listOf, offers } from './lists.ts'

describe('mailing lists', () => {
  it('reads a list’s ID, name and address', () => {
    const headers = 'From: anna@example.com\r\nList-Id: "Rust users"\r\n <rust-users.lists.Rust-Lang.org>\r\nList-Post: <mailto:rust-users@lists.rust-lang.org?subject=hi>\r\n'
    expect(listOf(headers)).toEqual({ id: 'rust-users.lists.rust-lang.org', name: 'Rust users', post: 'rust-users@lists.rust-lang.org' })
  })

  it('decodes a name written in encoded words', () => {
    expect(listOf('List-Id: =?utf-8?q?Verein_M=C3=BCnchen?= <verein.example.org>\r\n')?.name).toBe('Verein München')
  })

  it('names a list by its ID where it gives no name', () => {
    expect(listOf('List-Id: <news.example.com>\r\nList-Post: NO (posting not allowed on this list)\r\n')).toEqual({ id: 'news.example.com', name: 'news.example.com' })
    expect(listIdOf('List-ID: announce.example.com\r\n')).toBe('announce.example.com')
  })

  it('names a list by its sender’s domain where its name and ID are machine-made', () => {
    const headers = 'From: Sebastian <info@angelshop.example>\r\nList-Id: 2e903af543342b2656fefb3e8mc list <2e903af543342b2656fefb3e8.c4e02fb22a.list-id.mcsv.net>\r\n'
    expect(listOf(headers)).toEqual({ id: '2e903af543342b2656fefb3e8.c4e02fb22a.list-id.mcsv.net', name: 'angelshop.example' })
    expect(listOf('From: info@angelshop.example\r\nList-Id: a1b2c3d4e5f6a7b8c9d0 <news.example.com>\r\n')?.name).toBe('news.example.com')
  })

  it('takes the identifier from the last <> of the value', () => {
    expect(listOf('List-Id: "Dev <news>" <dev.news.example.org>\r\n')).toEqual({ id: 'dev.news.example.org', name: 'Dev <news>' })
    expect(listOf('List-Id: <>\r\n')).toBeNull()
  })

  it('finds none in mail that came through no list', () => {
    expect(listOf('From: anna@example.com\r\nList-Unsubscribe: <mailto:u@example.com>\r\n')).toBeNull()
    expect(listIdOf('')).toBeNull()
  })
})

const headers = (uris, oneClick = true) =>
  `List-Unsubscribe: ${uris.map((u) => `<${u}>`).join(', ')}\r\n${oneClick ? 'List-Unsubscribe-Post: List-Unsubscribe=One-Click\r\n' : ''}`

describe('offers', () => {
  it('finds the link, the address and one-click', () => {
    expect(offers(headers(['mailto:unsub@list.example?subject=stop', 'https://list.example/u/1']))).toEqual({
      url: 'https://list.example/u/1',
      mailto: 'mailto:unsub@list.example?subject=stop',
      oneClick: true,
    })
  })

  it('reads headers folded over several lines, whatever their case', () => {
    const folded = 'list-unsubscribe: <mailto:unsub@list.example>,\r\n <https://list.example/u/2>\r\nLIST-UNSUBSCRIBE-POST:\r\n\tList-Unsubscribe=One-Click\r\n'
    expect(offers(folded)).toEqual({ url: 'https://list.example/u/2', mailto: 'mailto:unsub@list.example', oneClick: true })
  })

  it('takes the first web link and the first address of several', () => {
    const found = offers(headers(['http://list.example/a', 'https://list.example/b', 'MAILTO:one@list.example', 'mailto:two@list.example'], false))
    expect(found).toEqual({ url: 'http://list.example/a', mailto: 'MAILTO:one@list.example', oneClick: false })
  })

  it('finds nothing without the header', () => {
    expect(offers('Subject: Hi\r\nX-List-Unsubscribe: <https://list.example/u>\r\n')).toEqual({ url: undefined, mailto: undefined, oneClick: false })
  })

  it('does not take another List-Unsubscribe-Post value for one-click', () => {
    expect(offers('List-Unsubscribe: <https://list.example/u>\r\nList-Unsubscribe-Post: Something=Else\r\n').oneClick).toBe(false)
  })
})

describe('howToUnsubscribe', () => {
  const gmail = { kind: 'google', email: 'me@gmail.com', imap: { host: 'imap.gmail.com' } }
  const signature = (domain, signed) => `DKIM-Signature: v=1; a=rsa-sha256; d=${domain}; s=k1;\r\n\th=From:To:Subject:${signed}; bh=abc=; b=def==`
  const mail = (unsubscribe, results = ['dkim=pass header.d=shop.example', 'dmarc=pass header.from=shop.example'], signed = signature('shop.example', 'List-Unsubscribe:List-Unsubscribe-Post')) =>
    simpleParser(
      [
        'Received: from mail.shop.example by mx.google.com with ESMTPS id y; Wed, 21 Oct 2026 01:02:02 -0700',
        ...results.map((r) => `Authentication-Results: mx.google.com; ${r}`),
        signed,
        'From: Shop <news@shop.example>',
        'To: me@gmail.com',
        unsubscribe.trimEnd(),
        '',
        'Sale',
      ].join('\r\n'),
    )

  it('unsubscribes in one click from a confirmed sender that offers it', async () => {
    expect(howToUnsubscribe(new Incoming(await mail(headers(['https://shop.example/u'])), gmail, []))).toBe('one-click')
  })

  it('only offers it to an unconfirmed sender, or without one-click', async () => {
    expect(howToUnsubscribe(new Incoming(await mail(headers(['https://shop.example/u']), []), gmail, []))).toBe('offered')
    expect(howToUnsubscribe(new Incoming(await mail(headers(['https://shop.example/u']), ['dkim=fail header.d=shop.example', 'dmarc=fail header.from=shop.example']), gmail, []))).toBe('offered')
    expect(howToUnsubscribe(new Incoming(await mail(headers(['https://shop.example/u'], false)), gmail, []))).toBe('offered')
    expect(howToUnsubscribe(new Incoming(await mail(headers(['http://shop.example/u'])), gmail, []))).toBe('offered')
    expect(howToUnsubscribe(new Incoming(await mail(headers(['mailto:leave@shop.example'])), gmail, []))).toBe('offered')
  })

  it('only offers it where the sender’s signature leaves out the unsubscribe headers', async () => {
    const offer = headers(['https://shop.example/u'])
    expect(howToUnsubscribe(new Incoming(await mail(offer, undefined, signature('shop.example', 'List-Unsubscribe')), gmail, []))).toBe('offered')
    expect(howToUnsubscribe(new Incoming(await mail(offer, ['dkim=pass header.d=mailer.example', 'dmarc=pass header.from=shop.example'], signature('mailer.example', 'List-Unsubscribe:List-Unsubscribe-Post')), gmail, []))).toBe('offered')
    expect(howToUnsubscribe(new Incoming(await mail(offer, ['spf=pass smtp.mailfrom=shop.example', 'dmarc=pass header.from=shop.example'], 'X-Mailer: Shop'), gmail, []))).toBe('offered')
  })

  it('only offers it where another signature of the sender’s leaves them out', async () => {
    const signatures = [signature('shop.example', 'List-Unsubscribe:List-Unsubscribe-Post'), signature('shop.example', 'Date')].join('\r\n')
    expect(howToUnsubscribe(new Incoming(await mail(headers(['https://shop.example/u']), undefined, signatures), gmail, []))).toBe('offered')
  })

  it('only offers it where an unsubscribe header comes twice', async () => {
    const twice = `List-Unsubscribe: <https://elsewhere.example/u>\r\n${headers(['https://shop.example/u'])}`
    expect(howToUnsubscribe(new Incoming(await mail(twice), gmail, []))).toBe('offered')
  })

  it('finds none in mail that offers none', async () => {
    expect(howToUnsubscribe(new Incoming(await mail('X-Mailer: Shop'), gmail, []))).toBe('none')
  })
})
