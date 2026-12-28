import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ForwardedText, markForwards } from './forwards'
import type { Person } from '../../../server/api/person.ts'

const nobody = () => false
const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html')
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim()

function card(html: string | null) {
  const doc = parse(html!)
  const forwarded = doc.querySelector('.dispatch-forwarded')!
  const note = doc.body.cloneNode(true) as HTMLElement
  note.querySelector('.dispatch-forwarded')?.remove()
  return { doc, note: text(note), from: text(forwarded.querySelector('.dispatch-forwarded-from')), to: text(forwarded.querySelector('.dispatch-forwarded-to')), body: text(forwarded.querySelector(':scope > .dispatch-forwarded-body')), forwarded }
}

describe('markForwards', () => {
  it('turns Gmail’s header into a card', () => {
    const html = `<div dir="ltr">Can you take this one?</div><br><div class="gmail_quote gmail_quote_container"><div dir="ltr" class="gmail_attr">---------- Forwarded message ---------<br>From: <strong class="gmail_sendername" dir="auto">Anna Becker</strong> <span dir="auto">&lt;<a href="mailto:anna@example.org">anna@example.org</a>&gt;</span><br>Date: Tue, 28 Oct 2026 at 09:14<br>Subject: Rooms<br>To: Lea &lt;<a href="mailto:lea@example.org">lea@example.org</a>&gt;<br></div><br><br><div dir="ltr">Hi Lea, the hotel needs the count.</div></div>`
    const shown = card(markForwards(html, 'Fwd: Rooms', nobody))
    expect(shown).toMatchObject({ note: 'Can you take this one?', from: 'Anna Becker', to: 'to Lea', body: 'Hi Lea, the hotel needs the count.' })
    expect(shown.forwarded.querySelector('a.dispatch-forwarded-from')?.getAttribute('href')).toBe('mailto:anna@example.org')
    expect(shown.doc.querySelector('.gmail_quote')).toBeNull()
  })

  it('reads Apple Mail’s, in its cited blockquote', () => {
    const html = `<div>FYI</div><div><br><blockquote type="cite"><div>Begin forwarded message:</div><br class="Apple-interchange-newline"><div style="margin: 0px;"><span><b>From: </b></span><span>Anna Becker &lt;<a href="mailto:anna@example.org">anna@example.org</a>&gt;<br></span></div><div style="margin: 0px;"><span><b>Subject: </b></span><span><b>Rooms</b><br></span></div><div style="margin: 0px;"><span><b>Date: </b></span><span>28 October 2026 at 09:14:00 CET<br></span></div><div style="margin: 0px;"><span><b>To: </b></span><span>Lea &lt;lea@example.org&gt;<br></span></div><br><div>Hi Lea.</div></blockquote></div>`
    const shown = card(markForwards(html, 'Fwd: Rooms', nobody))
    expect(shown).toMatchObject({ note: 'FYI', from: 'Anna Becker', body: 'Hi Lea.' })
    expect(shown.doc.querySelector('blockquote')).toBeNull()
  })

  it('reads Outlook’s forward by its subject alone', () => {
    const html = `<div>Approved, see below.</div><div id="appendonsend"></div><hr style="display:inline-block;width:98%"><div id="divRplyFwdMsg" dir="ltr"><font><b>From:</b> Anna Becker &lt;anna@example.org&gt;<br><b>Sent:</b> Tuesday, October 28, 2026 9:14 AM<br><b>To:</b> Lea Schubert &lt;lea@example.org&gt;<br><b>Subject:</b> Budget</font><div>&nbsp;</div></div><div>The budget is attached.</div><div>Anna</div>`
    const shown = card(markForwards(html, 'FW: Budget', nobody))
    expect(shown).toMatchObject({ note: 'Approved, see below.', from: 'Anna Becker', to: 'to Lea Schubert', body: 'The budget is attached.Anna' })
    expect(shown.doc.querySelector('hr')).toBeNull()
    expect(markForwards(html, 'RE: Budget', nobody)).toBeNull()
  })

  it('reads new Outlook’s forward with a bare header', () => {
    const html = `<div style="direction: ltr; font-family: Aptos; font-size: 10pt; color: black;"><b>Von:\n</b>Anna Becker | Club &lt;anna@example.org&gt;<br>\n<b>Datum: </b>Montag, 2. November 2026 um 17:39<br>\n<b>An: </b>Lea Schubert &lt;lea@example.org&gt;<br>\n<b>Cc: </b>Bo Ott &lt;bo@example.org&gt;<br>\n<b>Betreff: </b>Einladung</div>\n<div style="direction: ltr; font-family: Aptos;"><span><br>\n</span>Liebe alle,</div>\n<div id="mail-editor-reference-message-container"><div id="mail-editor-reference-message-body"><div class="elementToProof">wir laden euch ein.</div></div></div>`
    const shown = card(markForwards(html, 'WG: Einladung', nobody))
    expect(shown).toMatchObject({ note: '', from: 'Anna Becker | Club', to: 'to Lea Schubert', body: 'Liebe alle, wir laden euch ein.' })
    expect(markForwards(html, 'AW: Einladung', nobody)).toBeNull()
  })

  it('puts a forward in a forward in a card of its own', () => {
    const inner = `<div class="gmail_quote"><div class="gmail_attr">---------- Forwarded message ---------<br>From: Billing &lt;billing@example.com&gt;<br>Date: Fri, 24 Oct 2026 at 08:00<br>Subject: Invoice<br>To: Greta &lt;greta@example.org&gt;<br></div><br><div>Invoice attached.</div></div>`
    const html = `<div class="gmail_quote"><div class="gmail_attr">---------- Forwarded message ---------<br>From: Greta &lt;greta@example.org&gt;<br>Date: Mon, 27 Oct 2026 at 11:30<br>Subject: Fwd: Invoice<br>To: Jonas &lt;jonas@example.org&gt;<br></div><br><div>Yours, not mine.</div>${inner}</div>`
    const shown = card(markForwards(html, 'Fwd: Fwd: Invoice', nobody))
    expect(shown.note).toBe('')
    const nested = shown.forwarded.querySelector('.dispatch-forwarded-body .dispatch-forwarded')!
    expect(text(nested.querySelector('.dispatch-forwarded-from'))).toBe('Billing')
    expect(text(nested.querySelector('.dispatch-forwarded-body'))).toBe('Invoice attached.')
  })

  it('finds an iPhone forward below the signature', () => {
    const quote = (inside: string) => `<blockquote type="cite"><div dir="ltr">${inside}</div></blockquote>`
    const html = `<div dir="ltr">Sent from my iPhone</div><div dir="ltr"><br>Begin forwarded message:<br><br></div>${quote('<b>From:</b> Leo &lt;leo@example.org&gt;<br><b>Date:</b> 20. January 2026 at 20:52<br><b>Subject:</b> Fwd: Notes<br><br>')}${quote(`<div dir="ltr">Grüsse<div>Leo</div></div><div dir="ltr"><br>Anfang der weitergeleiteten Nachricht:<br><br></div>${quote('<b>Von:</b> Bira &lt;bira@example.org&gt;<br><b>Datum:</b> 1. Januar 2026 um 13:16<br><b>Betreff:</b> Notes<br><br>')}${quote('Dear all')}`)}`
    const doc = parse(markForwards(html, 'Fwd: Notes', nobody)!)
    const [leo, bira] = [...doc.querySelectorAll('.dispatch-forwarded')]
    expect(text(leo.querySelector('.dispatch-forwarded-from'))).toBe('Leo')
    expect(text(bira?.querySelector('.dispatch-forwarded-from'))).toBe('Bira')
    expect(text(bira?.querySelector('.dispatch-forwarded-body'))).toBe('Dear all')
    expect(text(leo.querySelector('.dispatch-forwarded-body'))).toMatch(/^GrüsseLeo/)
  })

  it('reads the forwards Dispatch writes itself', () => {
    const html = `<div dir="auto" style="font-family:-apple-system">Over to you.</div><div data-dispatch-quote><p>---------- Forwarded message ----------<br>From: Anna Becker &lt;anna@example.org&gt;<br>Date: 28 Oct 2026, 09:14<br>Subject: Rooms<br>To: Fynn &lt;fynn@example.org&gt;</p><div>Hi Fynn.</div></div>`
    const shown = card(markForwards(html, 'Fwd: Rooms', (p) => p.address === 'fynn@example.org'))
    expect(shown).toMatchObject({ note: 'Over to you.', from: 'Anna Becker', to: 'to me', body: 'Hi Fynn.' })
  })

  it('names the recipient of a forwarded conversation’s first message', () => {
    const html = `<p>---------- Forwarded conversation ----------<br>Subject: Re: Rooms</p><p>From: Anna Becker &lt;anna@example.org&gt;<br>Date: 28 Oct 2026, 09:14<br>Subject: Rooms<br>To: Ben Okafor &lt;ben@example.org&gt;</p><div>Hi Ben.</div>`
    expect(card(markForwards(html, 'Fwd: Re: Rooms', nobody))).toMatchObject({ from: 'Anna Becker', to: 'to Ben Okafor', body: 'Hi Ben.' })
  })

  it('names the user as Me, with no link to their own panel', () => {
    const html = `<div class="gmail_quote"><div class="gmail_attr">---------- Forwarded message ---------<br>From: Fynn &lt;fynn@example.org&gt;<br>Date: Tue, 28 Oct 2026<br>To: Anna &lt;anna@example.org&gt;<br></div><div>Hi</div></div>`
    const shown = card(markForwards(html, 'Fwd: Hi', (p) => p.address === 'fynn@example.org'))
    expect(shown.from).toBe('Me')
    expect(shown.forwarded.querySelector('a.dispatch-forwarded-from')).toBeNull()
  })

  it('leaves mail that forwards nothing alone', () => {
    expect(markForwards('<p>Hello</p>', 'Hello', nobody)).toBeNull()
    expect(markForwards('<p>I forwarded the message.</p>', 'Hi', nobody)).toBeNull()
    expect(markForwards('<div class="gmail_quote">---------- Forwarded message ---------<br>Hi Lea</div>', 'Fwd: Hi', nobody)).toBeNull()
  })
})

describe('ForwardedText', () => {
  it('shows a plain-text forward as a card, whose sender opens their panel', () => {
    const onPerson = vi.fn<(p: Person) => void>()
    const text = 'Can you take this one?\n\n---------- Forwarded message ---------\nFrom: Anna Becker <anna@example.org>\nDate: Tue, 28 Oct 2026 at 09:14\nSubject: Rooms\nTo: Lea <lea@example.org>\n\nHi Lea.'
    const { container } = render(<ForwardedText text={text} subject="Fwd: Rooms" isOwn={() => false} onPerson={onPerson} />)
    expect(container.querySelector('.forwarded-card-body')?.textContent).toBe('Hi Lea.')
    expect(container.textContent).not.toContain('Forwarded message')
    expect(screen.getByRole('group', { name: 'Forwarded' })).toBeTruthy()
    fireEvent.click(screen.getByText('Anna Becker'))
    expect(onPerson).toHaveBeenCalledWith({ name: 'Anna Becker', address: 'anna@example.org' })
  })
})
