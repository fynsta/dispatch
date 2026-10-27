// HTML mail in the reader: what it would load from the web, its frame, its links and their warnings, and keys pressed in it.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { account, day, FakeServer, mail } from '../../../test/fake-backend'
import type { Message, Summary } from '../api'
import { applyAppearance } from './appearance'
import { bodyStore } from './bodies'
import { Reader } from './Reader'
import { keyOf } from '../keys'
import { threadsOf } from './threads'
import { frameStyle, hasRemoteContent, keepHeights, linkText, opensOutside } from './MessageBody'

// The window that opens the UI hands it the server's token, which links to attachments carry.
vi.hoisted(() => sessionStorage.setItem('token', 'secret'))

const me = account('a1', 'me@example.com', 'Me')

const anna = { name: 'Anna Schmidt', address: 'anna@example.com' }

const ben = { name: 'Ben Okafor', address: 'ben@example.com' }

const shop = { name: 'Shop News', address: 'news@shop.example' }

function open(messages: Summary[], props: Partial<ComponentProps<typeof Reader>> = {}, bodies: Record<string, Partial<Message>> = {}, prepare = (_: FakeServer) => {}) {
  const server = new FakeServer({ accounts: [me], mail: messages }).install()
  for (const [id, body] of Object.entries(bodies)) server.bodies.set(id, body)
  prepare(server)
  const [thread] = threadsOf(messages.filter((m) => m.folder === 'INBOX'))
  const actions = { onLoaded: vi.fn(), onTrust: vi.fn(), onReply: vi.fn() }
  render(<Reader thread={thread} conversation={null} account={me} bodies={bodyStore()} imagesFrom={[]} {...actions} {...props} />)
  return { server, thread, ...actions }
}

/** The system set to the dark scheme or not, which `set` switches as the system would. */
function prefersDark(dark: boolean) {
  const listeners = new Set<() => void>()
  const scheme = { matches: dark, addEventListener: (_: string, f: () => void) => listeners.add(f), removeEventListener: (_: string, f: () => void) => listeners.delete(f) }
  vi.stubGlobal('matchMedia', () => scheme)
  return { set: (to: boolean) => ((scheme.matches = to), listeners.forEach((f) => f())) }
}

const frame = () => screen.getByTitle('Message') as HTMLIFrameElement

const NO_REMOTE = "default-src 'none'"

/** A conversation of three: an old one read, an unread reply, and my answer, newest. */
function conversation() {
  return [
    mail({ subject: 'Lunch?', messageId: '<1@test>', from: anna, seen: true, date: day(1), snippet: 'Do you have time?' }),
    mail({ subject: 'Re: Lunch?', messageId: '<2@test>', parents: ['<1@test>'], from: ben, date: day(2), snippet: 'Count me in' }),
    mail({ subject: 'Re: Lunch?', messageId: '<3@test>', parents: ['<2@test>'], from: anna, seen: true, date: day(3), snippet: 'See you there' }),
  ]
}

afterEach(() => {
  applyAppearance()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('looking for remote content', () => {
  it('finds what mail would load, and not what it only says', () => {
    expect(hasRemoteContent('<img src="https://x.example/a.png">')).toBe(true)
    expect(hasRemoteContent('<img src = \'//x.example/a.png\'>')).toBe(true)
    expect(hasRemoteContent('<div style="background: url( "https://x.example/a.png" )">')).toBe(true)
    expect(hasRemoteContent('<link rel="stylesheet" href="https://x.example/a.css">')).toBe(true)
    expect(hasRemoteContent('<img src="cid:logo"><p>src=https://x.example</p>')).toBe(true)
    expect(hasRemoteContent('<img src="data:image/png;base64,AAAA">')).toBe(false)
  })

  it.each([
    ['src= and spaces', `<img src=${' '.repeat(40_000)}`],
    ['url( and spaces', `<p style="background:url(${' '.repeat(40_000)}`],
    ['many <link without >', '<link '.repeat(20_000)],
  ])('looks through %s in linear time', (_name, html) => {
    const start = performance.now()
    hasRemoteContent(html)
    expect(performance.now() - start).toBeLessThan(1000)
  })
})

describe('HTML mail', () => {
  const html = (body: string) => {
    const message = mail({ from: shop, messageId: '<html@test>' })
    return { message, bodies: { '<html@test>': { html: `<html><body>${body}</body></html>` } } }
  }

  it('shows it in a frame without scripts, loading nothing from the web', async () => {
    const { message, bodies } = html('<h1>Sale</h1><img src="https://images.example.com/banner.jpg">')
    open([message], {}, bodies)
    await screen.findByText(/Images are off/)
    expect(frame()).toHaveAttribute('sandbox', 'allow-same-origin allow-popups allow-popups-to-escape-sandbox')
    const doc = frame().getAttribute('srcdoc')!
    expect(doc).toContain(NO_REMOTE)
    expect(doc).toContain('<base target="_blank">')
    expect(doc).toContain('<h1>Sale</h1>')
    // A mail's body as wide as the frame keeps the frame's padding inside it, rather than scrolling sideways by it.
    expect(doc).toContain('body { box-sizing: border-box; }')
  })

  it.each([
    ['an image', '<img src="https://images.example.com/a.png">'],
    ['an image without a scheme', "<img src='//images.example.com/a.png'>"],
    ['a srcset', '<img srcset="https://images.example.com/a.png 2x">'],
    ['a table background', '<td background="http://images.example.com/bg.png">'],
    ['a video poster', '<video poster="https://images.example.com/p.png"></video>'],
    ['a CSS background', '<div style="background: url(https://images.example.com/bg.png)">x</div>'],
    ['a quoted CSS url', "<div style=\"background-image: url( '//images.example.com/bg.png')\">x</div>"],
    ['a stylesheet', '<link rel="stylesheet" href="https://fonts.example.com/a.css">'],
  ])('says images are off when it would load %s', async (_, body) => {
    const { message, bodies } = html(body)
    open([message], {}, bodies)
    expect(await screen.findByText('Images are off to prevent tracking.')).toBeInTheDocument()
  })

  it.each([
    ['an image it carries itself', '<img src="data:image/png;base64,iVBORw0KGgo=">'],
    ['a link', '<a href="https://example.com/sale">Shop now</a>'],
    ['text alone', '<p>Plain words about https://example.com</p>'],
  ])('says nothing about images for %s', async (_, body) => {
    const { message, bodies } = html(body)
    open([message], {}, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(screen.queryByText(/Images are off/)).toBeNull()
    expect(frame().getAttribute('srcdoc')).toContain(NO_REMOTE)
  })

  it('sends no referrer from the frame, so images the user allows do not learn the local server', async () => {
    const { message, bodies } = html('<p>Hi</p>')
    open([message], {}, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(frame().getAttribute('srcdoc')).toContain('<meta name="referrer" content="no-referrer">')
  })

  it.each([
    ['unsafe-url', '<meta name="referrer" content="unsafe-url"><p>Hi</p>'],
    ['in capitals, and unquoted', '<META NAME=Referrer CONTENT=origin><p>Hi</p>'],
    ['written the other way round', '<meta content="always" name="referrer"/><p>Hi</p>'],
  ])('keeps mail from setting its own referrer: %s', async (_, body) => {
    const { message, bodies } = html(body)
    open([message], {}, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    const doc = frame().getAttribute('srcdoc')!
    expect(doc.match(/<meta[^>]*referrer[^>]*>/gi)).toEqual(['<meta name="referrer" content="no-referrer">'])
    expect(doc).toContain('<p>Hi</p>')
  })

  it('shows the images when asked', async () => {
    const { message, bodies } = html('<img src="https://images.example.com/a.png">')
    const { onTrust } = open([message], {}, bodies)
    fireEvent.click(await screen.findByRole('button', { name: 'Show' }))
    expect(screen.queryByText(/Images are off/)).toBeNull()
    expect(frame().getAttribute('srcdoc')).not.toContain(NO_REMOTE)
    expect(onTrust).not.toHaveBeenCalled()
  })

  it('says how many trackers it blocked, and never loads them, even with images shown', async () => {
    const pixel = '<img src="https://u1.ct.sendgrid.net/wf/open?upn=a" width="1" height="1">'
    const { message, bodies } = html(`<img src="https://images.example.com/a.png">${pixel}<img src="https://github.com/notifications/beacon/A.gif">`)
    open([message], {}, bodies)
    const count = await screen.findByText('2 trackers blocked')
    expect(count).toHaveAttribute('title', 'Never loaded, even with images shown: SendGrid, GitHub')
    expect(screen.getByText('Images are off to prevent tracking.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show' }))
    const doc = frame().getAttribute('srcdoc')!
    expect(doc).toContain('https://images.example.com/a.png')
    expect(doc).not.toContain('sendgrid')
    expect(doc).not.toContain('beacon')
    expect(screen.getByText('2 trackers blocked')).toBeInTheDocument()
  })

  it('says trackers were blocked in mail from a sender whose images show', async () => {
    const { message, bodies } = html('<p>Hi</p><img src="https://shop.us1.list-manage.com/track/open.php?u=1" width="1" height="1">')
    open([message], { imagesFrom: ['@shop.example'] }, bodies)
    expect(await screen.findByText('1 tracker blocked')).toHaveAttribute('title', 'Never loaded, even with images shown: Mailchimp')
    expect(screen.queryByText(/Images are off/)).toBeNull()
    expect(frame().getAttribute('srcdoc')).not.toContain('list-manage')
  })

  it('keeps images left off as boxes without their addresses', async () => {
    const { message, bodies } = html('<img src="https://images.example.com/a.png">')
    open([message], {}, bodies)
    await screen.findByText(/Images are off/)
    expect(frame().getAttribute('srcdoc')).toContain('<img data-blocked-src="https://images.example.com/a.png">')
  })

  it('trusts the sender for good when asked', async () => {
    const { message, bodies } = html('<img src="https://images.example.com/a.png">')
    const { onTrust } = open([message], {}, bodies)
    fireEvent.click(await screen.findByRole('button', { name: 'Allow sender' }))
    expect(onTrust).toHaveBeenCalledWith('news@shop.example')
  })

  it("trusts the sender's whole domain for good when asked", async () => {
    const { message, bodies } = html('<img src="https://images.example.com/a.png">')
    const { onTrust } = open([message], {}, bodies)
    fireEvent.click(await screen.findByRole('button', { name: 'Allow domain' }))
    expect(onTrust).toHaveBeenCalledWith('@shop.example')
  })

  it('keeps the colours mail was sent with in the light scheme', async () => {
    const { message, bodies } = html('<table bgcolor="#ffffff"><tr><td style="color: #000">Sale</td></tr></table>')
    open([message], {}, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(frame().getAttribute('srcdoc')).toContain('<table bgcolor="#ffffff">')
    expect(frame().getAttribute('srcdoc')).toContain('color-scheme: light')
    expect(screen.queryByRole('button', { name: 'Original colors' })).toBeNull()
  })

  it('turns mail dark in the dark scheme, and shows it as sent when asked', async () => {
    prefersDark(true)
    const { message, bodies } = html('<table bgcolor="#ffffff"><tr><td style="color: #000">Sale</td></tr></table>')
    open([message], {}, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(frame().getAttribute('srcdoc')).toContain('<table bgcolor="#12171b">')
    expect(frame().getAttribute('srcdoc')).toContain('style="color: #e6ebee"')
    expect(frame().getAttribute('srcdoc')).toContain('color-scheme: dark')
    fireEvent.click(screen.getByRole('button', { name: 'Original colors' }))
    expect(frame().getAttribute('srcdoc')).toContain('<table bgcolor="#ffffff">')
    expect(frame().getAttribute('srcdoc')).toContain('color-scheme: light')
    fireEvent.click(screen.getByRole('button', { name: 'Dark colors' }))
    expect(frame().getAttribute('srcdoc')).toContain('<table bgcolor="#12171b">')
  })

  it('follows the system from light to dark', async () => {
    const scheme = prefersDark(false)
    const { message, bodies } = html('<p style="background: white">Sale</p>')
    open([message], {}, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(frame().getAttribute('srcdoc')).toContain('background: white')
    act(() => scheme.set(true))
    expect(frame().getAttribute('srcdoc')).toContain('background: #12171b')
  })

  it('shows mail dark in the dark theme set in Dispatch, whatever the system shows', async () => {
    const scheme = prefersDark(true)
    act(() => applyAppearance({ theme: 'light' }))
    const { message, bodies } = html('<p style="background: white">Sale</p>')
    open([message], {}, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(frame().getAttribute('srcdoc')).toContain('background: white')
    act(() => (scheme.set(false), applyAppearance({ theme: 'dark' })))
    expect(frame().getAttribute('srcdoc')).toContain('background: #12171b')
  })

  it('shows mail as sent in the dark scheme when set to, with the moon to turn it dark', async () => {
    prefersDark(true)
    applyAppearance({ darkMail: false })
    const { message, bodies } = html('<table bgcolor="#ffffff"><tr><td>Sale</td></tr></table>')
    open([message], {}, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(frame().getAttribute('srcdoc')).toContain('<table bgcolor="#ffffff">')
    fireEvent.click(screen.getByRole('button', { name: 'Dark colors' }))
    expect(frame().getAttribute('srcdoc')).toContain('<table bgcolor="#12171b">')
  })

  it("sizes mail's text with the app's", async () => {
    applyAppearance({ textSize: 'large' })
    const { message, bodies } = html('<p>Sale</p>')
    open([message], {}, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(frame().getAttribute('srcdoc')).toContain('font: 16px/1.6')
  })

  it('shows the images of a trusted sender at once', async () => {
    const { message, bodies } = html('<img src="https://images.example.com/a.png">')
    open([message], { imagesFrom: ['news@shop.example'] }, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(screen.queryByText(/Images are off/)).toBeNull()
    expect(frame().getAttribute('srcdoc')).not.toContain(NO_REMOTE)
  })

  it('shows the images of anyone at a trusted domain at once', async () => {
    const { message, bodies } = html('<img src="https://images.example.com/a.png">')
    open([message], { imagesFrom: ['@shop.example'] }, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(screen.queryByText(/Images are off/)).toBeNull()
    expect(frame().getAttribute('srcdoc')).not.toContain(NO_REMOTE)
  })

  it('keeps images off for another domain that ends the same', async () => {
    const { message, bodies } = html('<img src="https://images.example.com/a.png">')
    open([message], { imagesFrom: ['@op.example', 'shop.example'] }, bodies)
    expect(await screen.findByText(/Images are off/)).toBeInTheDocument()
  })
  it('hides an HTML reply’s quote, and shows it whole on asking', async () => {
    open([mail({ messageId: '<re@test>' })], {}, { '<re@test>': { html: '<p>Yes, at noon.</p><p>On Tue, Anna wrote:</p><blockquote type="cite">Lunch?</blockquote>' } })
    await waitFor(() => expect(frame().srcdoc).toContain('Yes, at noon.'))
    expect(frame().srcdoc).not.toContain('Lunch?')
    fireEvent.click(screen.getByRole('button', { name: 'Show quoted text' }))
    expect(frame().srcdoc).toContain('Lunch?')
  })

  it('keeps the height of an image sized by its height alone, and lets one with a width keep its shape', () => {
    const doc = new DOMParser().parseFromString(
      '<img id="avatar" width="60" height="60" style="width: auto; max-width: 100%"><img id="plus" height="60"><img id="banner" width="600" height="300"><img id="set" height="60" style="height: 20px"><img id="share" height="50%">',
      'text/html',
    )
    keepHeights(doc)
    const height = (id: string) => doc.getElementById(id)!.style.height
    expect([height('avatar'), height('plus'), height('banner'), height('set'), height('share')]).toEqual(['60px', '60px', '', '20px', ''])
  })

  it('fits a wide article video to the reader without shrinking the text', () => {
    // Lateral Thinking's article declares its videos 1920 × 1080; jsdom cannot measure layout, so check the rule
    // that constrains the video before the reader measures the page for zoom.
    const host = document.createElement('div')
    host.innerHTML = `${frameStyle(false, 16)}<video width="1920" height="1080"></video>`
    document.body.append(host)
    const video = host.querySelector('video')!
    expect(getComputedStyle(video).maxWidth).toBe('100%')
    expect(getComputedStyle(video).height).toBe('auto')
    host.remove()
  })

  it('has every link open in a window of its own, whatever target the mail names, but leaves places in the mail alone', () => {
    const doc = new DOMParser().parseFromString('<a id="self" href="https://example.com/" target="_self">a</a><a id="top" href="https://example.com/" target="_top">b</a><a id="plain" href="https://example.com/">c</a><a id="note" href="#n" target="_self">d</a>', 'text/html')
    opensOutside(doc)
    const target = (id: string) => doc.getElementById(id)!.getAttribute('target')
    expect([target('self'), target('top'), target('plain'), target('note')]).toEqual(['_blank', '_blank', '_blank', '_self'])
  })

  it('makes a web address written as text a link, but not one in a link, a style or a field', () => {
    // As the ESTA's status mail writes it: an address in the text, no <a> around it.
    const doc = new DOMParser().parseFromString(
      '<body>Please visit https://esta.cbp.dhs.gov/esta\r\n\tto check your application. <a href="https://x.test/">https://x.test/</a><style>a{background:url(https://y.test/a.png)}</style><textarea>https://z.test/</textarea></body>',
      'text/html',
    )
    linkText(doc)
    expect([...doc.querySelectorAll('a')].map((a) => [a.getAttribute('href'), a.textContent])).toEqual([
      ['https://esta.cbp.dhs.gov/esta', 'https://esta.cbp.dhs.gov/esta'],
      ['https://x.test/', 'https://x.test/'],
    ])
    expect(doc.body.textContent).toContain('Please visit https://esta.cbp.dhs.gov/esta\n\tto check your application.')
  })
})

describe('links in mail', () => {
  const ELSTER = 'https://www.dojoshubukan.com/de/ELSTER-Zahlungsportal/info.php'
  /** HTML mail with `body`, in its frame as Chromium would show it; and a click on a link, true where it would open. */
  async function inFrame(body: string, message: Partial<Message> = {}, props: Partial<ComponentProps<typeof Reader>> = {}) {
    vi.stubGlobal('open', vi.fn())
    open([mail({ messageId: '<links@test>' })], props, { '<links@test>': { html: body, ...message } })
    await waitFor(() => expect(frame()).toBeInTheDocument())
    // jsdom shows no srcdoc: the frame is given what Chromium would show of it, and told it has loaded.
    const doc = frame().contentDocument!
    doc.body.innerHTML = body
    fireEvent.load(frame())
    const click = (link: Element) => {
      let opens = true
      act(() => void (opens = link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))))
      return opens
    }
    return { doc, click }
  }

  it('asks before a link in a message with reasons to doubt it opens, showing where it goes and why', async () => {
    const hints = ["This says it's from Elster, but it was sent from usac.edu.gt."]
    const { doc, click } = await inFrame(`<a href="${ELSTER}">Zum ELSTER-Zahlungsportal</a>`, { hints })
    expect(click(doc.querySelector('a')!)).toBe(false)
    const ask = screen.getByRole('alertdialog', { name: 'Open this link?' })
    expect(within(ask).getByTitle(ELSTER)).toHaveTextContent('www.dojoshubukan.com/de/ELSTER-Zahlungsportal/info.php')
    expect(ask.querySelector('.site')).toHaveTextContent(/^www\.dojoshubukan\.com$/)
    expect(ask).toHaveTextContent(hints[0])
    // Not opening is what ↵ does, on the button focused.
    expect(within(ask).getByRole('button', { name: /Don’t open/ })).toHaveFocus()
    fireEvent.click(within(ask).getByRole('button', { name: /Don’t open/ }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(window.open).not.toHaveBeenCalled()
    click(doc.querySelector('a')!)
    fireEvent.click(screen.getByRole('button', { name: 'Open anyway' }))
    expect(window.open).toHaveBeenCalledWith(ELSTER, '_blank', 'noreferrer')
  })

  it('asks before a link whose text is an address on another site, and says so above the message', async () => {
    const deceptive = [{ href: 'https://paypal-verify.ru/login', says: 'paypal.com', goes: 'paypal-verify.ru' }]
    const { doc, click } = await inFrame('<a href="https://paypal-verify.ru/login">www.paypal.com</a> <a href="https://example.org/">Our shop</a>', { deceptive })
    expect(screen.getByRole('note', { name: 'Reasons to be careful' })).toHaveTextContent('A link says paypal.com, but goes to paypal-verify.ru.')
    expect(click(doc.querySelectorAll('a')[0])).toBe(false)
    expect(screen.getByRole('alertdialog')).toHaveTextContent('The link says paypal.com, but goes to paypal-verify.ru.')
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' })
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('asks as well before a middle click opens such a link', async () => {
    const deceptive = [{ href: 'https://paypal-verify.ru/login', says: 'paypal.com', goes: 'paypal-verify.ru' }]
    const { doc } = await inFrame('<a href="https://paypal-verify.ru/login">www.paypal.com</a>', { deceptive })
    const middle = new (doc.defaultView as Window & typeof globalThis).MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 })
    let opens = true
    act(() => void (opens = doc.querySelector('a')!.dispatchEvent(middle)))
    expect(opens).toBe(false)
    expect(screen.getByRole('alertdialog')).toHaveTextContent('The link says paypal.com, but goes to paypal-verify.ru.')
  })

  it('also guards a listed link opened through its context menu', async () => {
    const url = 'https://example.org/bad'
    const { doc } = await inFrame(`<a href="${url}">Open account</a>`, { unsafeLinks: [{ href: url, url, source: 'PhishTank', checked: Date.now(), expires: Date.now() + 3600_000 }] })
    act(() => void doc.querySelector('a')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 })))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open link' }))
    expect(window.open).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog', { name: 'Open this link?' })).toHaveTextContent('PhishTank')
  })
  it('keeps opening behind Dispatch behind the same explicit warning', async () => {
    const url = 'https://example.org/bad', onOpenAs = vi.fn()
    const { doc } = await inFrame(`<a href="${url}">Open account</a>`, { unsafeLinks: [{ href: url, url, source: 'PhishTank', checked: Date.now(), expires: Date.now() + 3600_000 }] }, { onOpenAs })
    act(() => void doc.querySelector('a')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 })))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open behind Dispatch' }))
    expect(onOpenAs).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Open anyway' }))
    expect(onOpenAs).toHaveBeenCalledWith(url, true)
  })
  it('hides a dismissed reputation note while keeping the listed link confirmation', async () => {
    const url = 'https://example.org/bad'
    const { doc, click } = await inFrame(`<a href="${url}">Open account</a>`, { unsafeLinks: [{ href: url, url, source: 'PhishTank', checked: Date.now(), expires: Date.now() + 3600_000 }] }, { dismissed: ['<links@test>'], trustedSenders: ['anna@example.com'] })
    expect(screen.queryByRole('note', { name: 'Reasons to be careful' })).toBeNull()
    expect(click(doc.querySelector('a')!)).toBe(false)
    expect(screen.getByRole('alertdialog', { name: 'Open this link?' })).toHaveTextContent('PhishTank')
    expect(window.open).not.toHaveBeenCalled()
  })

  it('lets links in other mail open as they are', async () => {
    const { doc, click } = await inFrame('<a href="https://example.org/">Our shop</a>')
    expect(click(doc.querySelector('a')!)).toBe(true)
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('shows where the link under the pointer goes, beside the pointer, its site apart from the rest', async () => {
    const { doc } = await inFrame(`<a href="${ELSTER}">Zum ELSTER-Zahlungsportal</a>`)
    act(() => void doc.querySelector('a')!.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 100, clientY: 50 })))
    const tip = document.querySelector<HTMLElement>('.link-tip')!
    expect(tip.style.left).toBe('114px')
    expect(tip.style.top).toBe('70px')
    expect(tip.querySelector('.site')).toHaveTextContent(/^www\.dojoshubukan\.com$/)
    expect(tip.querySelector('.rest')).toHaveTextContent('/de/ELSTER-Zahlungsportal/info.php')
    act(() => void doc.body.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 100, clientY: 90 })))
    expect(document.querySelector('.link-tip')).toBeNull()
  })

  it('shows a footnote on hover and follows it within the message', async () => {
    const { doc, click } = await inFrame('<p>Text<sup id="fnref:1"><a href="#fn:1" role="doc-noteref">1</a></sup></p><ol><li id="fn:1"><p>A note. <a href="#fnref:1" role="doc-backlink">↩</a></p></li></ol>')
    const mark = doc.querySelector('[role="doc-noteref"]')!
    const note = doc.getElementById('fn:1')!
    note.scrollIntoView = vi.fn()
    act(() => void mark.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 100, clientY: 50 })))
    expect(document.querySelector('.link-tip')).toHaveTextContent('A note.')
    expect(document.querySelector('.link-tip')).not.toHaveTextContent('↩')
    expect(click(mark)).toBe(false)
    expect(note.scrollIntoView).toHaveBeenCalled()
  })
})

describe('dismissing a warning', () => {
  it('offers a per-message dismissal for a listed link even when the sender is trusted', async () => {
    const onDismiss = vi.fn()
    open([mail({ messageId: '<listed@test>', from: anna })], { trustedSenders: ['anna@example.com'], onDismiss }, {
      '<listed@test>': { messageId: '<listed@test>', from: anna, unsafeLinks: [{ href: 'https://example.org/bad', url: 'https://example.org/bad', source: 'PhishTank', checked: Date.now(), expires: Date.now() + 3600_000 }] },
    })
    const note = await screen.findByRole('note', { name: 'Reasons to be careful' })
    expect(note).toHaveTextContent('PhishTank lists https://example.org/bad as a phishing link.')
    fireEvent.click(within(note).getByRole('button', { name: 'Dismiss' }))
    const ask = screen.getByRole('alertdialog', { name: 'Dismiss this warning for good?' })
    expect(ask).toHaveTextContent('Listed links will still ask before opening.')
    expect(within(ask).queryByRole('button', { name: /Always trust/ })).toBeNull()
    fireEvent.click(within(ask).getByRole('button', { name: 'This message only' }))
    expect(onDismiss).toHaveBeenCalledWith({ messageId: '<listed@test>' })
  })
  it('does not present expired URL evidence as a current match', async () => {
    open([mail({ messageId: '<expired@test>' })], {}, { '<expired@test>': { unsafeLinks: [{ href: 'https://example.org/bad', url: 'https://example.org/bad', source: 'PhishTank', checked: 1, expires: 2 }] } })
    await screen.findByText(/^Text of/)
    expect(screen.queryByRole('note')).toBeNull()
  })
  const hints = ["The message forwarded here says it's from Elster, but it was sent from usac.edu.gt.", "This says it's from Elster, but it was sent from usac.edu.gt."]
  const whenTrusted = [hints[0]]
  const warned = (props: Partial<ComponentProps<typeof Reader>> = {}) => {
    const onDismiss = vi.fn()
    open([mail({ messageId: '<warned@test>', from: anna })], { onDismiss, ...props }, { '<warned@test>': { messageId: '<warned@test>', from: anna, hints, whenTrusted } })
    return onDismiss
  }

  it('asks whether for this message or for all the sender’s mail, keeping it on ↵ or Esc', async () => {
    const onDismiss = warned()
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }))
    const ask = screen.getByRole('alertdialog', { name: 'Dismiss this warning for good?' })
    expect(within(ask).getByRole('button', { name: /Keep warning/ })).toHaveFocus()
    fireEvent.keyDown(ask, { key: 'Escape' })
    expect(screen.queryByRole('alertdialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    fireEvent.click(screen.getByRole('button', { name: 'This message only' }))
    expect(onDismiss).toHaveBeenCalledWith({ messageId: '<warned@test>' })
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    fireEvent.click(screen.getByRole('button', { name: 'Always trust anna@example.com' }))
    expect(onDismiss).toHaveBeenLastCalledWith({ sender: 'anna@example.com' })
  })

  it('shows no warning on a message dismissed', async () => {
    warned({ dismissed: ['<warned@test>'] })
    await screen.findByText(/^Text of/)
    expect(screen.queryByRole('note')).toBeNull()
  })

  it('shows of a trusted sender’s mail only what holds still, as what a message they forwarded claims', async () => {
    warned({ trustedSenders: ['anna@example.com'] })
    const note = await screen.findByRole('note', { name: 'Reasons to be careful' })
    expect(note).toHaveTextContent(hints[0])
    expect(note).not.toHaveTextContent(hints[1])
    // Trusted already, they are offered only this message.
    fireEvent.click(within(note).getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('button', { name: /Always trust/ })).toBeNull()
  })
})

describe('keys in HTML mail', () => {
  const heard: KeyboardEvent[] = []
  const hear = (e: Event) => heard.push(e as KeyboardEvent)
  beforeEach(() => (heard.length = 0, window.addEventListener('keydown', hear)))
  afterEach(() => window.removeEventListener('keydown', hear))

  /** A mail with a survey's field in its frame, and the keydowns the window gets from it. */
  async function survey() {
    open([mail({ messageId: '<survey@test>' })], {}, { '<survey@test>': { html: '<p>Quick survey</p><input id="answer"><div id="rich" contenteditable="true"></div>' } })
    await waitFor(() => expect(frame()).toBeInTheDocument())
    // jsdom shows no srcdoc: the frame is given what Chromium would show of it, and told it has loaded.
    const doc = frame().contentDocument!
    doc.body.innerHTML = '<p id="text">Quick survey</p><input id="answer"><div id="rich" contenteditable="true"></div>'
    fireEvent.load(frame())
    // As the keyboard sends it: keyDown on the element in the frame's own realm, with its keyCode and code.
    const type = (id: string, key: string) =>
      doc.getElementById(id)!.dispatchEvent(new (doc.defaultView as typeof globalThis).KeyboardEvent('keydown', { key, code: `Key${key.toUpperCase()}`, bubbles: true, cancelable: true }))
    return type
  }

  it('keeps what is typed into a field in the mail from the app’s shortcuts', async () => {
    const type = await survey()
    type('answer', 'e')
    type('rich', 'e')
    expect(heard).toEqual([])
  })

  it('still gives the app a key typed in the mail’s text', async () => {
    const type = await survey()
    type('text', 'e')
    expect(heard.map((e) => e.key)).toEqual(['e'])
  })

  it('tells the app Caps Lock is on, as the key pressed in the mail did', async () => {
    await survey()
    const text = frame().contentDocument!.getElementById('text')!
    text.dispatchEvent(new (frame().contentWindow as unknown as typeof globalThis).KeyboardEvent('keydown', { key: 'J', code: 'KeyJ', modifierCapsLock: true, bubbles: true }))
    expect(heard.map((e) => keyOf(e))).toEqual(['J'])
  })
})
