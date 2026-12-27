import { describe, expect, it } from 'vitest'
import { quotedMails } from '../../../server/mail/quotedmail.ts'
import { isQuoted, quotedMessage, withQuoted } from './quoted'
import type { Message, Summary } from '../../../server/api/mail.ts'

const mailsOf = (html: string, subject = 'Re: Plan') => quotedMails(new DOMParser().parseFromString(html, 'text/html'), subject, new Date('2026-11-04T09:00:00Z'))
const text = (html: string) => new DOMParser().parseFromString(html, 'text/html').body.textContent!.replace(/\s+/g, ' ').trim()

const summary = (id: string, over: Partial<Summary> = {}): Summary => ({
  id,
  accountId: 'a',
  folder: 'INBOX',
  uid: 1,
  messageId: `<${id}@example.org>`,
  parents: [],
  threadId: null,
  from: { name: 'Clara Weber', address: 'clara@example.org' },
  to: [],
  subject: 'Re: Plan',
  date: '2026-11-04T09:00:00.000Z',
  woke: null,
  seen: false,
  starred: false,
  draft: false,
  snippet: '',
  ...over,
})
const body = (html: string): Message => ({ subject: 'Re: Plan', from: {}, replyTo: [], to: [], cc: [], date: '', references: [], html, text: '', attachments: [], unsubscribe: 'none' })

const outlook = `<div class="WordSection1"><p>Passt, ich bin dabei.</p><div style="border:none;border-top:solid #E1E1E1 1.0pt"><p><b>Von:</b> Tom Berger &lt;tom@example.org&gt;<br><b>Gesendet:</b> Montag, 3. November 2026 14:20<br><b>An:</b> Clara Weber &lt;clara@example.org&gt;<br><b>Cc:</b> Ben Okafor &lt;ben@example.org&gt;; Mila Krause &lt;mila@example.org&gt;<br><b>Betreff:</b> AW: Plan</p></div><p>Dann Donnerstag um zehn?</p><div style="border:none;border-top:solid #E1E1E1 1.0pt"><p><b>Von:</b> Clara Weber &lt;clara@example.org&gt;<br><b>Gesendet:</b> Montag, 3. November 2026 09:05<br><b>An:</b> Tom Berger &lt;tom@example.org&gt;<br><b>Betreff:</b> Plan</p></div><p>Wann passt es euch?</p></div>`

const gmail = `<div dir="ltr">Super, bis dann.</div><br><div class="gmail_quote gmail_quote_container"><div dir="ltr" class="gmail_attr">Am Mo., 3. Nov. 2026 um 14:20 Uhr schrieb Tom Berger &lt;<a href="mailto:tom@example.org">tom@example.org</a>&gt;:<br></div><blockquote class="gmail_quote" style="margin:0 0 0 .8ex;border-left:1px #ccc solid;padding-left:1ex"><div dir="ltr">Dann Donnerstag um zehn?</div><br><div class="gmail_quote"><div dir="ltr" class="gmail_attr">On Mon, Nov 3, 2026 at 9:05 AM "Weber, Clara" &lt;clara@example.org&gt; wrote:<br></div><blockquote class="gmail_quote"><div dir="ltr">Wann passt es euch?</div></blockquote></div></blockquote></div>`

describe('quotedMails', () => {
  it('reads each mail out of Outlook’s quote, with its header', () => {
    const [tom, clara] = mailsOf(outlook)
    expect(tom).toMatchObject({ from: { name: 'Tom Berger', address: 'tom@example.org' }, to: [{ name: 'Clara Weber', address: 'clara@example.org' }], subject: 'AW: Plan' })
    expect(tom.cc.map((p) => p.address)).toEqual(['ben@example.org', 'mila@example.org'])
    expect(new Date(tom.sent!).getHours()).toBe(14)
    expect(text(tom.html)).toBe('Dann Donnerstag um zehn?')
    expect(clara.from.address).toBe('clara@example.org')
    expect(text(clara.html)).toBe('Wann passt es euch?')
    expect(clara.text).toBe('Wann passt es euch?')
  })

  it('reads Gmail’s nested quotes in any language', () => {
    const [tom, clara] = mailsOf(gmail)
    expect(tom.from).toEqual({ name: 'Tom Berger', address: 'tom@example.org' })
    expect(new Date(tom.sent!).getDate()).toBe(3)
    expect(text(tom.html)).toBe('Dann Donnerstag um zehn?')
    expect(clara.from).toEqual({ name: 'Clara Weber', address: 'clara@example.org' })
    expect(new Date(clara.sent!).getHours()).toBe(9)
    const [unquoted] = mailsOf(`<div>Ja.</div><div class="gmail_quote"><div class="gmail_attr">On Fri, 27 Feb 2026 at 14:59, Weber, Clara &lt;clara@example.org&gt; wrote:</div><blockquote class="gmail_quote">Hallo</blockquote></div>`)
    expect(unquoted).toMatchObject({ from: { name: 'Clara Weber' }, date: 'On Fri, 27 Feb 2026 at 14:59' })
    expect(new DOMParser().parseFromString(tom.html, 'text/html').querySelector('blockquote')).toBeNull()
  })

  it('reads Apple Mail’s attribution', () => {
    const [anna] = mailsOf(`<div>Thanks!</div><div><br><blockquote type="cite"><div>On 3 Nov 2026, at 10:12, Eva Roth wrote:</div><br><div>Here it is.</div></blockquote></div>`)
    expect(anna.from).toEqual({ name: 'Eva Roth' })
    expect(text(anna.html)).toBe('Here it is.')
  })

  it('reads the quote of a reply that says nothing but its attachments', () => {
    const reply = `<div class="gmail_quote"><div class="gmail_attr">On Mon, Nov 3, 2026 at 9:05 AM Clara Weber &lt;clara@example.org&gt; wrote:</div><blockquote class="gmail_quote">Wann?</blockquote></div>`
    expect(mailsOf(reply)).toEqual([])
    const [clara] = quotedMails(new DOMParser().parseFromString(reply, 'text/html'), 'Re: Plan', new Date('2026-11-04T09:00:00Z'), true)
    expect(clara.from.address).toBe('clara@example.org')
  })

  it('reads none out of what is not a plain quote', () => {
    expect(mailsOf(outlook, 'WG: Plan')).toEqual([])
    expect(mailsOf(`<p>On Tue, Anna wrote:</p><blockquote type="cite">Lunch?</blockquote><p>Yes!</p><blockquote type="cite">Where?</blockquote>`)).toEqual([])
    expect(mailsOf(`<p>Yes.</p><blockquote type="cite">Lunch?</blockquote>`)).toEqual([])
  })
})

describe('withQuoted', () => {
  const reply = summary('mila', {
    from: { name: 'Mila Krause', address: 'mila@example.org' },
    parents: ['<clara@example.org>', '<tom@example.org>'],
  })

  it('adds the quoted mails a conversation lacks', () => {
    const list = withQuoted([reply], (m) => (m.id === 'mila' ? body(`<p>Ich auch.</p>${outlook.replace('<div class="WordSection1"><p>Passt, ich bin dabei.</p>', '<div>')}`) : undefined))
    expect(list.map((m) => m.from.address)).toEqual(['clara@example.org', 'tom@example.org', 'mila@example.org'])
    const [clara, tom] = list
    expect(tom).toMatchObject({ messageId: '<tom@example.org>', parents: ['<clara@example.org>'], seen: true })
    expect(clara).toMatchObject({ messageId: '<clara@example.org>', parents: [] })
    expect(isQuoted(tom) && tom.quoted.in).toBe(reply)
  })

  it('adds them from a reply sent as plain text alone', () => {
    const plain: Message = {
      ...body(''),
      html: null,
      text: 'Ich auch.\n\n-----Ursprüngliche Nachricht-----\nVon: Tom Berger <tom@example.org>\nGesendet: Montag, 3. November 2026 14:20\nAn: Clara Weber <clara@example.org>\nBetreff: AW: Plan\n\nDann Donnerstag um zehn?\n\nAm Mo., 3. Nov. 2026 um 09:05 schrieb Clara Weber <clara@example.org>:\n> Wann passt es euch?',
    }
    const list = withQuoted([reply], (m) => (m.id === 'mila' ? plain : undefined))
    expect(list.map((m) => m.from.address)).toEqual(['clara@example.org', 'tom@example.org', 'mila@example.org'])
    const [clara, tom] = list
    expect(quotedMessage(tom as never, plain)).toMatchObject({ html: null, text: 'Dann Donnerstag um zehn?' })
    expect(quotedMessage(clara as never, plain)).toMatchObject({ html: null, text: 'Wann passt es euch?' })
  })

  it('adds them from a reply without references', () => {
    const plain: Message = { ...body(''), html: null, text: 'Ich auch.\n\nAm Mo., 3. Nov. 2026 um 09:05 schrieb Clara Weber <clara@example.org>:\n> Wann passt es euch?' }
    const list = withQuoted([{ ...reply, parents: [] }], (m) => (m.id === 'mila' ? plain : undefined))
    expect(list.map((m) => m.from.address)).toEqual(['clara@example.org', 'mila@example.org'])
    expect(list[0]).toMatchObject({ messageId: null, parents: [] })
  })

  it('stops at the first quoted mail the conversation holds', () => {
    const clara = summary('clara', { date: '2026-11-03T08:05:00.000Z' })
    const list = withQuoted([clara, reply], (m) => (m.id === 'mila' ? body(`<p>Ich auch.</p>${outlook.replace('<div class="WordSection1"><p>Passt, ich bin dabei.</p>', '<div>')}`) : undefined))
    expect(list.map((m) => m.id)).toEqual(['clara', 'mila/quoted/0', 'mila'])
  })

  it('passes over a quoted mail in Trash, on to those gone', () => {
    const tom = summary('tom', { from: { name: 'Tom Berger', address: 'tom@example.org' }, date: '2026-11-03T13:20:00.000Z' })
    const list = withQuoted([reply], (m) => (m.id === 'mila' ? body(`<p>Ich auch.</p>${outlook.replace('<div class="WordSection1"><p>Passt, ich bin dabei.</p>', '<div>')}`) : undefined), [tom])
    expect(list.map((m) => m.messageId)).toEqual(['<clara@example.org>', '<mila@example.org>'])
  })

  it('knows a quoted mail written in another time zone', () => {
    const clara = summary('clara', { date: '2026-11-03T17:05:40.000Z' })
    const plain: Message = { ...body(''), html: null, text: 'Ich auch.\n\nAm Mo., 3. Nov. 2026 um 09:05 schrieb Clara Weber <clara@example.org>:\n> Wann passt es euch?' }
    const list = withQuoted([clara, { ...reply, parents: [] }], (m) => (m.id === 'mila' ? plain : undefined))
    expect(list.map((m) => m.id)).toEqual(['clara', 'mila'])
  })

  it('adds nothing while the reply’s body hasn’t loaded, or when it answers a message the conversation holds', () => {
    expect(withQuoted([reply], () => undefined)).toEqual([reply])
    const tom = summary('tom', { parents: ['<clara@example.org>'] })
    expect(withQuoted([tom, reply], (m) => (m.id === 'mila' ? body(outlook) : undefined))).toEqual([tom, reply])
  })

  it('gives a quoted message a body', () => {
    const replyBody = body(`<p>Ich auch.</p>${outlook.replace('<div class="WordSection1"><p>Passt, ich bin dabei.</p>', '<div>')}`)
    const tom = withQuoted([reply], () => replyBody)[1]
    if (!isQuoted(tom)) throw new Error('not quoted')
    const message = quotedMessage(tom, replyBody)
    expect(message).toMatchObject({ messageId: '<tom@example.org>', references: ['<clara@example.org>'], subject: 'AW: Plan' })
    expect(message.cc.map((p) => p.address)).toEqual(['ben@example.org', 'mila@example.org'])
    expect(quotedMessage(tom, replyBody)).toBe(message)
  })
})
