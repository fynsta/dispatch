import { describe, expect, it } from 'vitest'
import { actionOf } from './actions.ts'

// As GitHub marks up its notifications.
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

  it('reads one in microdata, from its target, with its name tidied', () => {
    expect(actionOf(microdata, 'orders@mail.example.com')).toEqual({ name: 'Track package', url: 'https://shop.example.com/orders/12' })
  })

  it('reads JSON-LD escaped as HTML or broken across lines, as Airbnb and Booking.com send theirs', () => {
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

  it('leaves actions that do something by themselves, and addresses other than web pages', () => {
    expect(actionOf(json({ handler: { url: 'https://github.com/confirm' }, name: 'Approve' }, 'ConfirmAction'), 'noreply@github.com')).toBeNull()
    expect(actionOf(json({ url: 'javascript:alert(1)', name: 'View' }), 'noreply@github.com')).toBeNull()
  })

  it('says nothing for mail without markup, or with markup that isn’t JSON', () => {
    expect(actionOf('<p>schema.org is a site</p>', 'a@github.com')).toBeNull()
    expect(actionOf('<script type="application/ld+json">{ schema.org</script>', 'a@github.com')).toBeNull()
    expect(actionOf(null, 'a@github.com')).toBeNull()
  })
})
