import { describe, expect, it } from 'vitest'
import { markdownToHtml } from '../../../server/mail/markdown.ts'
import { blankDraft, firstName, forwardAllDraft, identityFor, isRecipient, recipients, replyAs, replyDraft, signatureBlock, signatureOf, swapSignature, typedRecipients, withFirstName } from './drafts'
import type { Account, Identity } from '../../../server/api/accounts.js'
import type { Message } from '../../../server/api/mail.js'

const account: Account = { id: 'me', kind: 'password', name: 'Me', email: 'Me@Example.com' }
const me = { name: 'Me', address: 'me@example.com' }
const anna = { name: 'Anna', address: 'anna@example.com' }
const ben = { name: 'Ben', address: 'ben@example.com' }
const carla = { name: '', address: 'carla@example.com' }

const message = (fields: Partial<Message> = {}): Message => ({
  subject: 'Lunch',
  from: anna,
  replyTo: [],
  to: [me, ben],
  cc: [carla],
  date: '2026-10-20T10:00:00.000Z',
  messageId: '<2@x>',
  references: ['<1@x>'],
  html: null,
  text: 'Line one\nLine two',
  attachments: [],
  unsubscribe: false,
  ...fields,
})
const when = (m: Message) => new Date(m.date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

describe('signatures', () => {
  it('puts a signature after the line that marks it', () => {
    expect(signatureBlock('Fynn\n')).toBe('\n\n-- \nFynn')
    expect(signatureBlock('  ')).toBe('')
    expect(signatureBlock()).toBe('')
  })

  it('swaps the old signature for the new one where the draft still has it', () => {
    const text = `Hello${signatureBlock('Old')}`
    expect(swapSignature(text, 'Old', 'New')).toBe(`Hello${signatureBlock('New')}`)
    expect(swapSignature(text, 'Old', '')).toBe('Hello')
  })

  it('puts a signature in as it is, a $ in it too', () => {
    expect(swapSignature(`Hi${signatureBlock('Me')}`, 'Me', 'Foo $$ Consulting, $& $1')).toBe(`Hi${signatureBlock('Foo $$ Consulting, $& $1')}`)
  })

  it('puts a first name in for {first_name} as it is, a $ in it too', () => {
    expect(withFirstName('Hi {first_name}, {first_name}!', 'Ma$$ Smith <m@example.com>')).toBe('Hi Ma$$, Ma$$!')
  })

  it('gives a message with nothing written the new signature, though the old account had none', () => {
    expect(swapSignature('', undefined, 'Work')).toBe(signatureBlock('Work'))
    expect(swapSignature('\n', '', '')).toBe('')
  })

  it('leaves the text alone when the old signature is gone or there was none', () => {
    expect(swapSignature('Hello\n\n-- \nEdited', 'Old', 'New')).toBe('Hello\n\n-- \nEdited')
    expect(swapSignature('Hello', undefined, 'New')).toBe('Hello')
    // A reply with nothing written yet takes the new one above the quote, as one begun from that address would have.
    expect(swapSignature('\n\nOn Monday, Anna wrote:\n> Hi', undefined, 'New')).toBe(`${signatureBlock('New')}\n\nOn Monday, Anna wrote:\n> Hi`)
  })

  it('starts a blank draft with the signature', () => {
    expect(blankDraft('a', 'Sig')).toEqual({ accountId: 'a', to: '', cc: '', bcc: '', subject: '', text: '\n\n-- \nSig', attachments: [] })
    expect(blankDraft('a').text).toBe('')
  })
})

describe('replyDraft', () => {
  it('replies to the sender, quoting the message below the signature', () => {
    const m = message()
    expect(replyDraft('reply', m, account, 'Sig')).toEqual({
      accountId: 'me',
      to: 'Anna <anna@example.com>',
      cc: '',
      bcc: '',
      subject: 'Re: Lunch',
      text: `\n\n-- \nSig\n\nOn ${when(m)}, Anna <anna@example.com> wrote:\n> Line one\n> Line two`,
      inReplyTo: '<2@x>',
      references: ['<1@x>', '<2@x>'],
      answering: { sender: 'Anna <anna@example.com>', people: ['anna@example.com', 'me@example.com', 'ben@example.com', 'carla@example.com'] },
      attachments: [],
    })
  })

  it('says whom a reply to a message from a list reaches the list at, unless the list was asked for', () => {
    const m = message({ list: { id: 'dev.x', name: 'Dev', post: 'dev@x.org' }, replyTo: [{ name: '', address: 'Dev@x.org' }] })
    expect(replyDraft('all', m, account).answering?.list).toEqual({ name: 'Dev', addresses: ['dev@x.org'] })
    expect(replyDraft('list', m, account).answering?.list).toBeUndefined()
  })

  it('replies to the sender only where Reply goes, but never to the list', () => {
    const desk = { name: 'Desk', address: 'desk@example.com' }
    expect(replyDraft('all', message({ replyTo: [desk] }), account).answering?.sender).toBe('Desk <desk@example.com>')
    const dev = { name: 'Dev', address: 'dev@x.org' }
    const list = { id: 'dev.x', name: 'Dev', post: 'dev@x.org' }
    expect(replyDraft('reply', message({ list, replyTo: [dev] }), account).answering?.sender).toBe('Anna <anna@example.com>')
  })

  it('has no sender to reply to alone where the list sends as itself', () => {
    const dev = { name: 'Anna via Dev', address: 'dev@x.org' }
    const m = message({ from: dev, replyTo: [dev], to: [dev], list: { id: 'dev.x', name: 'Dev', post: 'dev@x.org' } })
    expect(replyDraft('reply', m, account).answering).toMatchObject({ sender: '', list: { addresses: ['dev@x.org'] } })
  })

  it('keeps a Reply-To the author set to themselves out of the list’s addresses', () => {
    const m = message({ replyTo: [anna], list: { id: 'dev.x', name: 'Dev', post: 'dev@x.org' } })
    expect(replyDraft('all', m, account).answering?.list?.addresses).toEqual(['dev@x.org'])
  })

  it('names who a reply to your own message goes back to as the sender', () => {
    expect(replyDraft('all', message({ from: me }), account).answering?.sender).toBe('Ben <ben@example.com>')
  })

  it('answers and forwards encrypted mail encrypted, where the account can encrypt', () => {
    const secret = message({ security: { encrypted: { ok: true } } })
    const certified = { ...account, smime: { addresses: ['me@example.com'], sign: true } }
    expect(replyDraft('reply', secret, certified).encrypt).toBe(true)
    expect(replyDraft('forward', secret, certified).encrypt).toBe(true)
    expect(replyDraft('reply', secret, account).encrypt).toBeUndefined()
    expect(replyDraft('reply', message(), certified).encrypt).toBeUndefined()
  })

  it('does not add Re: or Fwd: twice, whatever their case', () => {
    expect(replyDraft('reply', message({ subject: 'RE: Lunch' }), account).subject).toBe('RE: Lunch')
    expect(replyDraft('all', message({ subject: 're: Lunch' }), account).subject).toBe('re: Lunch')
    expect(replyDraft('forward', message({ subject: 'FWD: Lunch' }), account).subject).toBe('FWD: Lunch')
  })

  it('does not put Re: before AW: or Antwort:, nor Fwd: before WG: or FW:, as German and other mail apps write them', () => {
    for (const subject of ['AW: Lunch', 'Antwort: Lunch', 'SV: Lunch', 'Re[2]: Lunch', 'Re : Lunch']) expect(replyDraft('reply', message({ subject }), account).subject).toBe(subject)
    for (const subject of ['WG: Lunch', 'FW: Lunch', 'TR: Lunch']) expect(replyDraft('forward', message({ subject }), account).subject).toBe(subject)
    // A reply to a forward, and the other way round, still say so.
    expect(replyDraft('reply', message({ subject: 'WG: Lunch' }), account).subject).toBe('Re: WG: Lunch')
    expect(replyDraft('forward', message({ subject: 'AW: Lunch' }), account).subject).toBe('Fwd: AW: Lunch')
    expect(replyDraft('reply', message({ subject: 'Reunion' }), account).subject).toBe('Re: Reunion')
  })

  it('answers the Reply-To address over the sender', () => {
    const draft = replyDraft('reply', message({ replyTo: [{ name: 'List', address: 'list@example.com' }] }), account)
    expect(draft.to).toBe('List <list@example.com>')
  })

  it('writes again to the recipients when answering your own message', () => {
    const draft = replyDraft('reply', message({ from: { name: 'Me', address: 'ME@example.com' }, to: [ben, carla], cc: [] }), account)
    expect(draft.to).toBe('Ben <ben@example.com>, carla@example.com')
  })

  it('copies everyone else on reply all, leaving out you and the sender', () => {
    const draft = replyDraft('all', message({ cc: [carla, { name: 'Anna again', address: 'ANNA@example.com' }] }), account)
    expect(draft.to).toBe('Anna <anna@example.com>')
    expect(draft.cc).toBe('Ben <ben@example.com>, carla@example.com')
  })

  it('replies to the list at its List-Post address, copying nobody', () => {
    const draft = replyDraft('list', message({ list: { id: 'lunch.example.com', name: 'Lunch club', post: 'lunch@example.com' }, replyTo: [anna] }), account)
    expect(draft).toMatchObject({ to: 'Lunch club <lunch@example.com>', cc: '', subject: 'Re: Lunch', inReplyTo: '<2@x>' })
  })

  it('replies to the group address it came through where no mailing list takes replies', () => {
    const team = { name: 'Team', address: 'team@example.com' }
    const draft = replyDraft('list', message({ to: [team], cc: [carla] }), account, undefined, undefined, undefined, [], { group: team })
    expect(draft).toMatchObject({ to: 'Team <team@example.com>', cc: '' })
  })

  it('leaves out on reply all those known to be in a group address it goes to', () => {
    const team = { name: 'Team', address: 'team@example.com' }
    const draft = replyDraft('all', message({ to: [team, ben], cc: [carla] }), account, undefined, undefined, undefined, [], { members: new Set(['ben@example.com']) })
    expect(draft.cc).toBe('Team <team@example.com>, carla@example.com')
  })

  it('leaves out on reply all a person with no address, and none after it for that', () => {
    const nobody = { name: 'undisclosed-recipients' } as Message['to'][number]
    const draft = replyDraft('all', message({ to: [nobody, me], cc: [{ ...nobody, name: 'Board' }, ben, carla] }), account)
    expect(draft.cc).toBe('Ben <ben@example.com>, carla@example.com')
  })

  it('leaves Cc empty on a plain reply', () => {
    expect(replyDraft('reply', message(), account).cc).toBe('')
  })

  it('refers to the message even when it had no references', () => {
    expect(replyDraft('reply', message({ references: [] }), account).references).toEqual(['<2@x>'])
    const unnamed = replyDraft('reply', message({ messageId: undefined, references: ['<1@x>'] }), account)
    expect(unnamed.inReplyTo).toBeUndefined()
    expect(unnamed.references).toEqual(['<1@x>'])
  })

  it('forwards the message under a header, to nobody yet', () => {
    const m = message()
    const draft = replyDraft('forward', m, account, 'Sig')
    expect(draft.subject).toBe('Fwd: Lunch')
    expect(draft.to).toBe('')
    expect(draft.cc).toBe('')
    expect(draft.inReplyTo).toBeUndefined()
    expect(draft.references).toBeUndefined()
    // Plain text too goes below what is written, keeping its lines, so the composer shows it as it shows formatted mail.
    expect(draft.text).toBe('\n\n-- \nSig')
    expect(draft.quote).toBe(
      `<p>---------- Forwarded message ----------<br>From: Anna &lt;anna@example.com&gt;<br>Date: ${when(m)}<br>Subject: Lunch<br>To: Me &lt;me@example.com&gt;, Ben &lt;ben@example.com&gt;</p><div style="white-space:pre-wrap">Line one\nLine two</div>`,
    )
  })

  it('quotes formatted mail as its HTML in a blockquote, below the signature', () => {
    const m = message({ html: '<html><head><style>p { color: red }</style></head><body><p>Lunch at <b>noon</b>?</p></body></html>' })
    const draft = replyDraft('reply', m, account, 'Sig')
    expect(draft.text).toBe('\n\n-- \nSig')
    expect(draft.quote).toMatch(
      new RegExp(`^<p>On ${when(m).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, Anna &lt;anna@example.com&gt; wrote:</p><blockquote type="cite" style="[^"]+"><p>Lunch at <b>noon</b>\\?</p></blockquote>$`),
    )
  })

  it('forwards formatted mail as its HTML under the header', () => {
    const m = message({ html: '<p>Lunch at <b>noon</b>?</p>' })
    const draft = replyDraft('forward', m, account)
    expect(draft.text).toBe('')
    expect(draft.quote).toBe(
      `<p>---------- Forwarded message ----------<br>From: Anna &lt;anna@example.com&gt;<br>Date: ${when(m)}<br>Subject: Lunch<br>To: Me &lt;me@example.com&gt;, Ben &lt;ben@example.com&gt;</p><p>Lunch at <b>noon</b>?</p>`,
    )
  })

  it('quotes only the text chosen, in plain mail and formatted', () => {
    const m = message({ text: 'Line one\nLine two\nLine three' })
    expect(replyDraft('reply', m, account, undefined, undefined, 'Line two\nLine three').text).toBe(`\n\nOn ${when(m)}, Anna <anna@example.com> wrote:\n> Line two\n> Line three`)
    const formatted = message({ html: '<p>Lunch at <b>noon</b>?</p><p>Bring <i>cake</i></p>' })
    const draft = replyDraft('reply', formatted, account, undefined, undefined, 'Bring cake & <tea>')
    expect(draft.quote).toMatch(/<blockquote type="cite" style="[^"]+"><div style="white-space:pre-wrap">Bring cake &amp; &lt;tea&gt;<\/div><\/blockquote>$/)
    expect(draft.quote).not.toContain('noon')
  })

  it('quotes and forwards plain text as it was written, with nothing in it formatting', () => {
    const lines = ['2. Mai passt', '*wichtig*', '# 3 Leute', '- ja', '> nein', '__init__ und C:\\_x', 'Siehe https://example.com/_a_ und ~~so~~ [1](2)']
    const m = message({ from: { name: '1. FC *Anna*', address: 'anna@example.com' }, subject: '**Lunch**', text: lines.join('\n') })
    for (const kind of ['reply', 'forward'] as const) {
      const draft = replyDraft(kind, m, account)
      const html = draft.quote ?? markdownToHtml(draft.text)
      expect(html, kind).not.toMatch(/<(?:ol|ul|li|em|strong|s|h\d)\b/)
      const shown = html.replace(/<a href="https:\/\/example.com\/_a_">https:\/\/example.com\/_a_<\/a>/, 'https://example.com/_a_').replace(/<[^>]*>/g, '')
      for (const line of lines) expect(shown, kind).toContain(line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'))
      expect(shown, kind).toContain('1. FC *Anna*')
    }
  })

  it('starts without a signature when the account has none', () => {
    const m = message({ text: 'Hi' })
    expect(replyDraft('reply', m, account).text).toBe(`\n\nOn ${when(m)}, Anna <anna@example.com> wrote:\n> Hi`)
  })
})

describe('a quoted original’s HTML', () => {
  it('goes out without its scripts', () => {
    const m = message({ html: '<html><head><title>x</title></head><body><p>Hi</p><script>track()</script><SCRIPT src="https://t.example/x.js"></SCRIPT></body></html>' })
    const { quote } = replyDraft('reply', m, account) as { quote: string }
    expect(quote).toContain('<p>Hi</p>')
    expect(quote).not.toMatch(/script/i)
  })
})

describe('firstName', () => {
  it('is the first word of the first recipient’s name, or else of their address', () => {
    expect(firstName('Anna Schmidt <anna@example.com>, ben@example.com')).toBe('Anna')
    expect(firstName('anna.schmidt@example.com')).toBe('Anna')
  })

  it('is the given name of one written "Surname, Given", as a reply puts it', () => {
    expect(firstName('"Weber, Jonas" <jonas@example.com>, anna@example.com')).toBe('Jonas')
    expect(firstName('"Dr. Anna Müller" <anna@example.com>')).toBe('Anna')
    expect(firstName('"Prof. Dr. Weber, Jonas" <jonas@example.com>')).toBe('Jonas')
    expect(firstName('Dr. <dr@example.com>')).toBe('Dr.')
  })
})

describe('identities', () => {
  const identities: Identity[] = [
    { name: 'Me', email: 'me@example.com', source: 'account' },
    { name: 'Me', email: 'me@alias.com', source: 'google' },
    { name: 'Sales', email: 'sales@example.com', source: 'manual' },
  ]

  it('answers from the address a message was sent to', () => {
    expect(identityFor(message({ to: [ben], cc: [{ name: '', address: 'Sales@Example.com' }] }), account, identities)).toBe('sales@example.com')
    expect(identityFor(message({ to: [{ name: '', address: 'me@alias.com' }, { name: '', address: 'sales@example.com' }] }), account, identities)).toBe('me@alias.com')
  })

  it('answers your own message from the address it was from', () => {
    expect(identityFor(message({ from: { name: 'Sales', address: 'sales@example.com' }, to: [anna] }), account, identities)).toBe('sales@example.com')
  })

  it('leaves the account’s own address, or none found, to the account', () => {
    expect(identityFor(message(), account, identities)).toBeUndefined()
    expect(identityFor(message({ to: [{ name: 'List', address: 'list@example.org' }], cc: [] }), account, identities)).toBeUndefined()
  })

  it('replies from the identity, leaving it out of the copies', () => {
    const m = message({ to: [{ name: 'Sales', address: 'sales@example.com' }, ben], cc: [me] })
    const draft = replyDraft('all', m, account, 'Sales team', 'sales@example.com')
    expect(draft.from).toBe('sales@example.com')
    expect(draft.cc).toBe('Ben <ben@example.com>')
    expect(draft.text).toMatch(/^\n\n-- \nSales team\n/)
    expect(replyDraft('reply', m, account)).not.toHaveProperty('from')
  })

  it('copies nobody of yours on reply all, and each person once', () => {
    const alias = { name: 'Me', address: 'Me@Alias.com' }
    const sales = { name: 'Sales', address: 'sales@example.com' }
    // Sent to the account's own address first, so the reply goes from it, and to its alias and Sales besides.
    const m = message({ to: [me, alias, ben], cc: [sales, { name: 'Ben', address: 'BEN@example.com' }, carla, carla] })
    expect(identityFor(m, account, identities)).toBeUndefined()
    const draft = replyAs('all', m, account, identities, {})
    expect(draft.to).toBe('Anna <anna@example.com>')
    expect(draft.cc).toBe('Ben <ben@example.com>, carla@example.com')
  })

  it('answers mail in a mailbox’s shared folder as that mailbox, unless it went to another of your addresses', () => {
    const team = { name: '', email: 'team@example.com', source: 'shared' as const }
    const m = message({ to: [ben] })
    expect(replyAs('reply', m, account, [...identities, team], {}, undefined, {}, 'Team@example.com')).toMatchObject({ from: 'team@example.com' })
    expect(replyAs('reply', m, account, [...identities, team], {}, undefined, {}, 'other@example.com')).not.toHaveProperty('from')
    expect(replyAs('reply', m, account, [...identities, team], {}, undefined, {})).not.toHaveProperty('from')
    const toSales = message({ to: [{ name: 'Sales', address: 'sales@example.com' }] })
    expect(replyAs('reply', toSales, account, [...identities, team], {}, undefined, {}, 'team@example.com')).toMatchObject({ from: 'sales@example.com' })
  })

  it('answers your own message from an alias to the people it went to, not to you', () => {
    const m = message({ from: { name: 'Me', address: 'me@alias.com' }, to: [ben], cc: [me, carla] })
    const draft = replyAs('all', m, account, identities, {})
    expect(draft).toMatchObject({ from: 'me@alias.com', to: 'Ben <ben@example.com>', cc: 'carla@example.com' })
  })

  it('replies from the identity a message went to, with its signature', () => {
    const m = message({ to: [{ name: 'Sales', address: 'Sales@example.com' }] })
    const draft = replyAs('reply', m, account, identities, { me: 'Me', 'me sales@example.com': 'Sales team' })
    expect(draft.from).toBe('sales@example.com')
    expect(draft.text).toMatch(/^\n\n-- \nSales team\n/)
  })

  it('takes the identity’s signature, or else the account’s', () => {
    const signatures = { me: 'Me', 'me sales@example.com': 'Sales team', 'me me@alias.com': '  ' }
    expect(signatureOf(signatures, 'me', 'sales@example.com')).toBe('Sales team')
    expect(signatureOf(signatures, 'me', 'me@alias.com')).toBe('Me')
    expect(signatureOf(signatures, 'me')).toBe('Me')
  })
})

describe('recipients', () => {
  it('splits a line at its commas, but not in quotes', () => {
    expect(recipients('anna@example.com, Ben <ben@example.com>,  ')).toEqual(['anna@example.com', 'Ben <ben@example.com>'])
    expect(recipients('"Weber, Jonas" <jonas@example.com>, anna@example.com')).toEqual(['"Weber, Jonas" <jonas@example.com>', 'anna@example.com'])
    expect(recipients('Anna, ben@example.com')).toEqual(['Anna', 'ben@example.com'])
    expect(recipients('"A \\"B, C\\" D" <abcd@example.com>, ben@example.com')).toEqual(['"A \\"B, C\\" D" <abcd@example.com>', 'ben@example.com'])
    expect(recipients('')).toEqual([])
  })

  it('splits after an <address> that more follows, so none is taken for part of another’s name', () => {
    expect(recipients('Jonas <jonas@example.com> Anna <anna@example.com>')).toEqual(['Jonas <jonas@example.com>', 'Anna <anna@example.com>'])
    expect(recipients('"A > B" <ab@example.com> <c@example.com>, Dr (work) <d@example.com>')).toEqual(['"A > B" <ab@example.com>', '<c@example.com>', 'Dr (work) <d@example.com>'])
  })

  it('splits at semicolons too, as Outlook writes a list of addresses', () => {
    expect(recipients('anna@example.com; Ben <ben@example.com>;carla@example.com')).toEqual(['anna@example.com', 'Ben <ben@example.com>', 'carla@example.com'])
    expect(recipients('"Weber; Jonas" <jonas@example.com>; anna@example.com')).toEqual(['"Weber; Jonas" <jonas@example.com>', 'anna@example.com'])
  })

  it('keeps a word without an address apart from the named address after it, as the chips they were', () => {
    expect(recipients('zorro, Anna Becker <anna@example.com>')).toEqual(['zorro', 'Anna Becker <anna@example.com>'])
  })

  it('reads typed or pasted text’s “Weber, Jonas <…>” as one person, quoting the name as a line writes it', () => {
    expect(typedRecipients('Weber, Jonas <jonas@example.com>, ben@example.com')).toEqual(['"Weber, Jonas" <jonas@example.com>', 'ben@example.com'])
    expect(typedRecipients('"Weber; Jonas" <jonas@example.com>; Weber, Jonas <Jonas@Example.com>')).toEqual(['"Weber; Jonas" <jonas@example.com>', '"Weber, Jonas" <Jonas@Example.com>'])
    expect(typedRecipients('Anna, ben@example.com')).toEqual(['Anna', 'ben@example.com'])
  })

  it('takes an address alone or after a name, and nothing else', () => {
    expect(['anna@example.com', 'Anna <anna@example.com>', '"Weber, Jonas" <jonas@test>'].every(isRecipient)).toBe(true)
    expect(['Anna', 'anna@', '@example.com', 'Anna <>', 'anna @example.com'].some(isRecipient)).toBe(false)
  })
})

describe('forwarding a whole conversation', () => {
  const first = message({ subject: 'Lunch', text: 'Friday?', messageId: '<1@x>', date: '2026-10-20T10:00:00.000Z' })
  const second = message({ subject: 'Re: Lunch', from: me, to: [anna], cc: [], text: 'Noon works.', messageId: '<2@x>', date: '2026-10-20T11:00:00.000Z' })

  it('passes on every message, oldest first, each under its header', () => {
    const draft = forwardAllDraft([first, second], account, 'Sig')
    expect(draft.subject).toBe('Fwd: Re: Lunch')
    expect(draft.forwarding).toBe('<2@x>')
    expect(draft.to).toBe('')
    expect(draft.text).toBe(
      `\n\n-- \nSig\n\n---------- Forwarded conversation ----------\nSubject: Re: Lunch\n\n` +
        `From: Anna <anna@example.com>\nDate: ${when(first)}\nSubject: Lunch\nTo: Me <me@example.com>, Ben <ben@example.com>\n\nFriday?\n\n` +
        `From: Me <me@example.com>\nDate: ${when(second)}\nSubject: Re: Lunch\nTo: Anna <anna@example.com>\n\nNoon works.`,
    )
  })

  it('passes it on formatted where one message is, keeping the plain one’s lines', () => {
    const draft = forwardAllDraft([first, { ...second, html: '<html><body><p>Noon <b>works</b>.</p></body></html>' }], account)
    expect(draft.text).toBe('')
    expect(draft.quote).toContain('<div style="white-space:pre-wrap">Friday?</div><hr><p>From: Me &lt;me@example.com&gt;')
    expect(draft.quote).toMatch(/<p>Noon <b>works<\/b>\.<\/p>$/)
  })
})
