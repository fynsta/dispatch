import { describe, expect, it } from 'vitest'
import { imagesOff, trackersBy, trackersIn, withoutTrackers } from './images'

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
  ])('knows %s by its address', (company, tag) => {
    expect(by(`<p>Hi</p>${tag}`)).toEqual([company])
  })

  it.each([
    ['a pixel', '<img src="https://mail.shop.example/x/abc.gif" width="1" height="1">'],
    ['a pixel sized by its style', '<img src="https://mail.shop.example/x/abc.gif" style="width:1px;height:1px">'],
    ['a pixel of one side', '<img src="https://mail.shop.example/x/abc.gif" width="0">'],
    ['an image hidden', '<img src="https://mail.shop.example/x/abc.gif" style="display: none">'],
    ['an open path', '<img src="https://mail.shop.example/track/open?id=1">'],
  ])('finds %s anyone serves, by its site', (_, tag) => {
    expect(by(tag)).toEqual(['shop.example'])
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

  it('leaves backgrounds of any size, as nothing tells how large they show', () => {
    expect(trackersIn('<td background="https://images.shop.example/bg.png" style="background: url(https://images.shop.example/bg2.png)">Hi</td>')).toEqual([])
  })

  it('counts each address once, and each company once', () => {
    const pixel = '<img src="https://u1.ct.sendgrid.net/wf/open?upn=a">'
    const trackers = trackersIn(pixel + pixel + '<img src="https://u1.ct.sendgrid.net/wf/open?upn=b">')
    expect(trackers).toHaveLength(2)
    expect(trackersBy(trackers)).toEqual(['SendGrid'])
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
  it('keeps images from the web as boxes without their addresses, and lets nothing load', () => {
    const { html, allowed } = imagesOff('<img src="https://images.shop.example/a.png" srcset="https://images.shop.example/a@2x.png 2x"><img src="data:image/png;base64,AA">')
    expect(html).toBe('<img data-blocked-src="https://images.shop.example/a.png" data-blocked-srcset="https://images.shop.example/a@2x.png 2x"><img src="data:image/png;base64,AA">')
    expect(allowed).toEqual([])
  })

  it('lets one image shown load by its address alone, not its srcset or the others', () => {
    const { html, allowed } = imagesOff(
      '<img src="https://images.shop.example/a.png?w=600" srcset="https://images.shop.example/a@2x.png 2x"><img src="https://images.shop.example/b.png">',
      ['https://images.shop.example/a.png?w=600'],
    )
    expect(html).toBe('<img src="https://images.shop.example/a.png?w=600" data-blocked-srcset="https://images.shop.example/a@2x.png 2x"><img data-blocked-src="https://images.shop.example/b.png">')
    expect(allowed).toEqual(['https://images.shop.example/a.png'])
  })

  it('lets one without a scheme load by either, and escapes what would end its source', () => {
    expect(imagesOff('<img src="//cdn.shop.example/a;b,c.png">', ['//cdn.shop.example/a;b,c.png']).allowed).toEqual([
      'http://cdn.shop.example/a%3Bb%2Cc.png',
      'https://cdn.shop.example/a%3Bb%2Cc.png',
    ])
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
