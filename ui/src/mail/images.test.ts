import { describe, expect, it } from 'vitest'
import { imagesOff, remoteOff, siteOfPage, trackersBy, trackersIn, without, withoutTrackers } from './images'

const by = (html: string) => trackersIn(html).map((tracker) => tracker.by)

describe('trackersIn', () => {
  it.each([
    ['Mailchimp', '<img src="https://shop.us1.list-manage.com/track/open.php?u=1&id=2&e=3" width="1" height="1">'],
    ['SendGrid', '<img src="https://u123.ct.sendgrid.net/wf/open?upn=abc" alt="">'],
    ['HubSpot', '<img src="https://t.hubspotemail.net/e1t/o/5/abc">'],
    ['GitHub', '<img src="https://github.com/notifications/beacon/ABC.gif" height="1" width="1" alt="">'],
    ['Amazon SES', '<img src="https://abc.r.eu-west-1.awstrack.me/I0/0102/abc/1">'],
    ['Mailtrack', '<img src="https://mailtrack.io/trace/mail/abc.png">'],
    ['LinkedIn', '<img src="https://www.linkedin.com/emimp/ip_abc.gif">'],
    ['Oracle Responsys', '<img src="https://data.info.airline.example/ee/v1/open?params=v1.abc&tuid=6ae8&configId=7eb1" width="1" height="1">'],
    ['Oracle Responsys', '<img src="https://news.shop.example/pub/as?_ri_=X0Gzc2X%3DYQpglLjHJlYQGrz" width="1" height="1">'],
  ])('knows %s by its address', (company, tag) => {
    expect(by(`<p>Hi</p>${tag}`)).toEqual([company])
  })

  it.each([
    ['a pixel', '<img src="https://mail.shop.example/x/abc.gif" width="1" height="1">'],
    ['a pixel sized by its style', '<img src="https://mail.shop.example/x/abc.gif" style="width:1px;height:1px">'],
    ['a pixel of one side', '<img src="https://mail.shop.example/x/abc.gif" width="0">'],
    ['an image hidden, asked for with a query', '<img src="https://mail.shop.example/x/abc.gif?r=12" style="display: none">'],
    ['an image hidden, named for whom it was sent', '<img src="https://mail.shop.example/x/9f8e7d6c5b4a39281706f5e4.gif" hidden>'],
    ['an open path', '<img src="https://mail.shop.example/track/open?id=1">'],
  ])('finds %s anyone serves, by its site', (_, tag) => {
    expect(by(tag)).toEqual(['shop.example'])
  })

  it('leaves a hidden image whose address is the same for everyone', () => {
    expect(trackersIn('<img src="https://www.mollywhite.net/assets/images/placeholder_social.png" style="display: none;"/>')).toEqual([])
  })

  it("leaves hidden images from a feed's own site, but not its pixels", () => {
    const hidden = '<img src="https://cdn.blog.example/social.png?v=3" style="display: none">'
    const pixel = '<img src="https://cdn.blog.example/hit.gif?p=1" width="1" height="1">'
    expect(trackersIn(hidden + pixel, 'blog.example').map((tracker) => tracker.url)).toEqual(['https://cdn.blog.example/hit.gif?p=1'])
    expect(by(hidden)).toEqual(['blog.example'])
  })

  it.each([
    ['a picture', '<img src="https://images.shop.example/banner.jpg" width="600" height="300">'],
    ['a picture with no size', '<img src="https://images.shop.example/banner.jpg">'],
    ['a spacer as tall as a line', '<img src="https://images.shop.example/s.gif" width="1" height="20">'],
    ['an image it carries', '<img src="data:image/gif;base64,R0lGOD" width="1" height="1">'],
    ["GitHub's avatars", '<img src="https://avatars.githubusercontent.com/u/1?s=60" height="60">'],
    ["Mailchimp's images", '<img src="https://mcusercontent.com/abc/images/logo.png">'],
  ])('leaves %s', (_, tag) => {
    expect(trackersIn(tag)).toEqual([])
  })

  it.each([
    ['a table background', '<table background="https://shop.us1.list-manage.com/track/open.php?u=1&amp;id=2"><tr><td>Hi</td></tr></table>', 'Mailchimp'],
    ['a CSS background', '<div style="background: url(https://u1.ct.sendgrid.net/wf/open?upn=a)">Hi</div>', 'SendGrid'],
    ['a quoted CSS background', `<td style="background-image: url('https://github.com/notifications/beacon/A.gif')">Hi</td>`, 'GitHub'],
    ['a CSS background quoted as HTML writes it', '<div style="background-image: url(&quot;https://u1.ct.sendgrid.net/wf/open?upn=a&amp;b=1&quot;)">Hi</div>', 'SendGrid'],
    ['a style sheet', '<style>body { background: url("https://mail.shop.example/track/open?id=1") }</style>', 'shop.example'],
  ])('finds trackers in %s', (_, html, company) => {
    expect(by(html)).toEqual([company])
  })

  it('leaves backgrounds of any size', () => {
    expect(trackersIn('<td background="https://images.shop.example/bg.png" style="background: url(https://images.shop.example/bg2.png)">Hi</td>')).toEqual([])
  })

  it('counts each address once, and each company once', () => {
    const pixel = '<img src="https://u1.ct.sendgrid.net/wf/open?upn=a">'
    const trackers = trackersIn(pixel + pixel + '<img src="https://u1.ct.sendgrid.net/wf/open?upn=b">')
    expect(trackers).toHaveLength(2)
    expect(trackersBy(trackers)).toEqual([{ by: 'SendGrid', hosts: ['u1.ct.sendgrid.net'] }])
  })

  it('names a pixel by its site under a country’s second level', () => {
    expect(by('<img src="https://t.shop.co.uk/a.gif" width="1" height="1">')).toEqual(['shop.co.uk'])
    expect(siteOfPage('https://news.bbc.co.uk/story')).toBe('bbc.co.uk')
  })

  it('knows SendGrid on a host of the sender’s own', () => {
    expect(trackersBy(trackersIn('<img src="https://url8792.mail.shop.example/wf/open?upn=u001.a" width="1" height="1">'))).toEqual([
      { by: 'SendGrid', hosts: ['url8792.mail.shop.example'] },
    ])
  })
})

describe('withoutTrackers', () => {
  it('takes out their images and leaves the rest as it was', () => {
    const html = '<p>Hi <b>there</b></p><img src="https://u1.ct.sendgrid.net/wf/open?upn=a&amp;b=1" width="1"><img src="https://images.shop.example/a.png" alt="A">'
    expect(withoutTrackers(html, trackersIn(html))).toBe('<p>Hi <b>there</b></p><img src="https://images.shop.example/a.png" alt="A">')
  })
})

describe('withoutTrackers in backgrounds', () => {
  it('takes away their backgrounds and leaves the others', () => {
    const html = [
      '<table background="https://shop.us1.list-manage.com/track/open.php?u=1&amp;id=2" width="600"><tr>',
      '<td style="background: #fff url(https://u1.ct.sendgrid.net/wf/open?upn=a) no-repeat">A</td>',
      '<td background="https://images.shop.example/bg.png" style="background-image: url(\'https://images.shop.example/bg2.png\')">B</td>',
      '</tr></table><style>p { background: url("https://mail.shop.example/track/open?id=1") }</style>',
    ].join('')
    expect(withoutTrackers(html, trackersIn(html))).toBe(
      [
        '<table  width="600"><tr>',
        '<td style="background: #fff none no-repeat">A</td>',
        '<td background="https://images.shop.example/bg.png" style="background-image: url(\'https://images.shop.example/bg2.png\')">B</td>',
        '</tr></table><style>p { background: none }</style>',
      ].join(''),
    )
  })
})

describe('imagesOff', () => {
  it('reads a tag whose quoted value holds a >', () => {
    const { html } = imagesOff('<img alt="a>b" src="https://images.shop.example/a.png">')
    expect(html).toBe('<img alt="a>b" data-blocked-src="https://images.shop.example/a.png">')
    expect(trackersIn('<img alt="a>b" src="https://news.shop.example/open.php" width="1">').map((t) => t.url)).toEqual(['https://news.shop.example/open.php'])
    expect(imagesOff('<img alt="x src="https://a.example/b.png">'.repeat(3000)).html).toBeTypeOf('string')
  })

  it('keeps images from the web as boxes', () => {
    const { html, allowed } = imagesOff('<img src="https://images.shop.example/a.png" srcset="https://images.shop.example/a@2x.png 2x"><img src="data:image/png;base64,AA">')
    expect(html).toBe('<img data-blocked-src="https://images.shop.example/a.png" data-blocked-srcset="https://images.shop.example/a@2x.png 2x"><img src="data:image/png;base64,AA">')
    expect(allowed).toEqual([])
  })

  it('drops links the page would look up', () => {
    const lookup = 'rel="dns-prefetch" href="//anna.track.example"'
    const shown = (html: string) => new DOMParser().parseFromString(`${remoteOff(html)}<p title=">">`, 'text/html')
    expect(shown(`<link ${lookup}><p>Hi</p>`).body.firstElementChild?.outerHTML).toBe('<p>Hi</p>')
    const looksUp = (html: string) => shown(html).querySelector('link')
    for (const html of [`<li<link>nk ${lookup}>`, `<link title=">" ${lookup}>`, `<link ${lookup} `, `<link a"b="c>" ${lookup}>`]) expect(looksUp(html)).toBeNull()
    expect(remoteOff(`<template shadowrootmode="open"><template><link ${lookup}></template></template>`)).not.toContain('<link')
  })

  it('drops a link that shows only once the page is written out and read again', () => {
    const page = remoteOff('<form><math><mtext></form><form><mglyph><style></math><link rel="dns-prefetch" href="//anna.track.example"><p>Hi</p>')
    expect(new DOMParser().parseFromString(page, 'text/html').querySelector('link')).toBeNull()
  })

  it('drops a link that shows only to a page read as the frame reads it', () => {
    const page = without('link', '<math><mtext><p><table></table><mglyph><style><p><link rel="dns-prefetch" href="//anna.track.example">')
    expect(new DOMParser().parseFromString(`<!doctype html>${page}`, 'text/html').querySelector('link')).toBeNull()
  })

  it('shows no link that a dropped tag’s attribute held', () => {
    const held = `<link title="><a href='https://evil.example/'>https://www.paypal.com</a>"><p>Hi</p>`
    expect(new DOMParser().parseFromString(remoteOff(held), 'text/html').querySelector('a')).toBeNull()
  })

  it('lets one image shown load by its address alone', () => {
    const { html, allowed } = imagesOff(
      '<img src="https://images.shop.example/a.png?w=600" srcset="https://images.shop.example/a@2x.png 2x"><img src="https://images.shop.example/b.png">',
      ['https://images.shop.example/a.png?w=600'],
    )
    expect(html).toBe('<img src="https://images.shop.example/a.png?w=600" data-blocked-srcset="https://images.shop.example/a@2x.png 2x"><img data-blocked-src="https://images.shop.example/b.png">')
    expect(allowed).toEqual(['https://images.shop.example/a.png'])
  })

  it('keeps one on a port of its own blocked, as showing them all does', () => {
    const { html, allowed } = imagesOff('<img src="http://127.0.0.1:3000/api/settings">', ['http://127.0.0.1:3000/api/settings'])
    expect(html).toBe('<img data-blocked-src="http://127.0.0.1:3000/api/settings">')
    expect(allowed).toEqual([])
  })

  it('lets one without a scheme load by either', () => {
    expect(imagesOff('<img src="//cdn.shop.example/a;b,c.png">', ['//cdn.shop.example/a;b,c.png']).allowed).toEqual([
      'http://cdn.shop.example/a%3Bb%2Cc.png',
      'https://cdn.shop.example/a%3Bb%2Cc.png',
    ])
  })
})

describe('trackers written the way a regular expression does not read', () => {
  const PIX = 'https://t.mailer.example/track/open.gif?id=1'
  const loads = (html: string) => {
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const text = [...doc.querySelectorAll('style')].map((s) => s.textContent).join(' ') + [...doc.querySelectorAll('[style]')].map((s) => s.getAttribute('style')).join(' ')
    const attributes = [...doc.querySelectorAll('*')].flatMap((e) => [...e.attributes].map((a) => a.value))
    return [...attributes, text].some((value) => value.includes('t.mailer.example'))
  }
  const without = (html: string) => withoutTrackers(html, trackersIn(html))

  it.each([
    ['a > inside an attribute', `<img alt=">" src="${PIX}" width="1" height="1">`],
    ['a > in a title', `<img title='a>b' src="${PIX}" width="1" height="1">`],
    ['only a srcset', `<img srcset="${PIX} 1x, https://t.mailer.example/b.gif 2x" width="1" height="1">`],
    ['an image button', `<input type="image" src="${PIX}">`],
    ['a video poster', `<video poster="${PIX}"></video>`],
    ['an SVG image', `<svg><image href="${PIX}"></image></svg>`],
    ['a picture', `<picture><source srcset="${PIX}"><img width="1" height="1"></picture>`],
    ['a body background', `<body background="${PIX}"><p>x</p></body>`],
    ['image-set', `<style>p { background: image-set("${PIX}" 1x) }</style><p>x</p>`],
    ['an address written with entities', '<div style="background:url(&#104;ttps://t.mailer.example/track/open.gif?id=1)">x</div>'],
  ])('are found and taken out: %s', (_name, html) => {
    expect(loads(html)).toBe(true)
    expect(trackersBy(trackersIn(html)).map((company) => company.by)).toEqual(['mailer.example'])
    expect(loads(without(html))).toBe(false)
  })

  it('leaves ordinary mail as it was written', () => {
    const html = '<!doctype html><html><body><p>Hi</p><img src="https://cdn.shop.example/logo.png" width="120"><a href="https://shop.example/">Shop</a></body></html>'
    expect(without(html)).toBe(html)
  })
})

describe('mail built to make the scan slow', () => {
  const took = (work: () => unknown) => {
    const start = performance.now()
    work()
    return performance.now() - start
  }

  it.each([
    ['url( and spaces to the end', `<div style="background:url(${' '.repeat(4_000)}`],
    ['many url( without a )', `<div style="background:${'url('.repeat(30_000)}">x</div>`],
    ['url( and an unclosed quote', `<div style="background:url(${' '.repeat(5_000)}'">x</div>`],
  ])('finds trackers in %s in linear time', (_name, html) => {
    expect(took(() => trackersIn(html))).toBeLessThan(1000)
  })
})
