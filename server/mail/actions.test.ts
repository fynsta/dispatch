import { simpleParser } from 'mailparser'
import { describe, expect, it } from 'vitest'
import { Incoming } from '../trust/incoming.ts'
import { actionOf, shownAction } from './actions.ts'

const json = (action, type = 'ViewAction') =>
  `<html><body><p>Hi</p><script type="application/ld+json">${JSON.stringify([
    { '@context': 'http://schema.org', '@type': 'EmailMessage', potentialAction: { '@type': type, ...action }, description: 'View this Pull Request on GitHub' },
  ])}</script></body></html>`

const microdata = `<div itemscope itemtype="http://schema.org/EmailMessage">
  <div itemprop="potentialAction" itemscope itemtype="http://schema.org/ViewAction">
    <link itemprop="target" href="https://shop.example.com/orders/12"/>
    <meta itemprop="name" content="Track  package"/>
  </div>
</div><p>Your order has shipped.</p>`

describe('actionOf', () => {
  it('reads a ViewAction in JSON-LD', () => {
    const html = json({ url: 'https://github.com/fynsta/dispatch/pull/7', target: 'https://github.com/fynsta/dispatch/pull/7', name: 'View Pull Request' })
    expect(actionOf(html, 'notifications@github.com')).toEqual({ name: 'View Pull Request', url: 'https://github.com/fynsta/dispatch/pull/7' })
  })

  it('reads an action in microdata', () => {
    expect(actionOf(microdata, 'orders@mail.example.com')).toEqual({ name: 'Track package', url: 'https://shop.example.com/orders/12' })
  })

  it('reads JSON-LD escaped as HTML or broken across lines', () => {
    const action = { url: 'https://www.airbnb.com/trips/7', name: 'View trip' }
    const escaped = json(action).replace(/(<script[^>]*>)(.*)(<\/script>)/s, (_, open, body, close) => open + body.replaceAll('"', '&quot;') + close)
    expect(actionOf(escaped, 'automated@airbnb.com')).toEqual({ name: 'View trip', url: 'https://www.airbnb.com/trips/7' })
    const broken = json({ ...action, name: 'View\ntrip' }).replace('View\\ntrip', 'View\ntrip')
    expect(actionOf(broken, 'automated@airbnb.com')).toEqual({ name: 'View trip', url: 'https://www.airbnb.com/trips/7' })
  })

  it('takes an EntryPoint as the target', () => {
    expect(actionOf(json({ target: { '@type': 'EntryPoint', urlTemplate: 'https://github.com/x' } }), 'noreply@github.com')).toEqual({ name: '', url: 'https://github.com/x' })
  })

  it('shows nothing for a page off the sender’s site', () => {
    expect(actionOf(json({ url: 'https://github.com.evil.example/login', name: 'Sign in' }), 'notifications@github.com')).toBeNull()
    expect(actionOf(microdata, 'someone@other.example')).toBeNull()
  })

  it('leaves actions that do something by themselves', () => {
    expect(actionOf(json({ handler: { url: 'https://github.com/confirm' }, name: 'Approve' }, 'ConfirmAction'), 'noreply@github.com')).toBeNull()
    expect(actionOf(json({ url: 'javascript:alert(1)', name: 'View' }), 'noreply@github.com')).toBeNull()
  })

  it('says nothing for mail without usable markup', () => {
    expect(actionOf('<p>schema.org is a site</p>', 'a@github.com')).toBeNull()
    expect(actionOf('<script type="application/ld+json">{ schema.org</script>', 'a@github.com')).toBeNull()
    expect(actionOf(null, 'a@github.com')).toBeNull()
  })
})

describe('shownAction', () => {
  const gmail = { kind: 'google', email: 'me@gmail.com', imap: { host: 'imap.gmail.com' } }
  const html = json({ url: 'https://github.com/fynsta/dispatch/pull/7', name: 'View on GitHub' })
  const mail = (results) =>
    simpleParser(
      [
        'Received: from out.github.com by mx.google.com with ESMTPS id y; Wed, 21 Oct 2026 01:02:02 -0700',
        ...results.map((r) => `Authentication-Results: mx.google.com; ${r}`),
        'From: GitHub <notifications@github.com>',
        'To: me@gmail.com',
        'Content-Type: text/html',
        '',
        html,
      ].join('\r\n'),
    )

  it('keeps the sender’s name only when its domain is confirmed', async () => {
    expect(shownAction(new Incoming(await mail(['dmarc=pass header.from=github.com']), gmail, []), html)).toEqual({ name: 'View on GitHub', url: 'https://github.com/fynsta/dispatch/pull/7' })
    expect(shownAction(new Incoming(await mail([]), gmail, []), html)).toEqual({ name: '', url: 'https://github.com/fynsta/dispatch/pull/7' })
  })
})
