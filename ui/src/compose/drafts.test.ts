import { describe, expect, it } from 'vitest'
import { markdownToHtml } from '../../../server/text/markdownToHtml.ts'
import { ownBy } from '../../../server/text/addresses.ts'
import { blankDraft, forwardAllDraft, forwardDraft, identityFor, replyAs, replyDraft, withFirstName } from './drafts'
import { signatureBlock, signatureOf, swapSignature } from './signatures'
import { keptTime } from '../times'
import type { Account, Identity } from '../../../server/api/accounts.ts'
import type { Message } from '../../../server/api/mail.ts'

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
  unsubscribe: 'none',
  ...fields,
})
const when = (m: Message) => keptTime(new Date(m.date))

describe('signatures', () => {
  it('puts a signature after the line that marks it', () => {
    expect(signatureBlock('Fynn\n')).toBe('\n\n-- \nFynn')
    expect(signatureBlock('  ')).toBe('')
    expect(signatureBlock()).toBe('')
  })

  it('swaps the old signature for the new one', () => {
    const text = `Hello${signatureBlock('Old')}`
    expect(swapSignature(text, 'Old', 'New')).toBe(`Hello${signatureBlock('New')}`)
    expect(swapSignature(text, 'Old', '')).toBe('Hello')
  })

  it('puts a signature in as it is', () => {
    expect(swapSignature(`Hi${signatureBlock('Me')}`, 'Me', 'Foo $$ Consulting, $& $1')).toBe(`Hi${signatureBlock('Foo $$ Consulting, $& $1')}`)
  })

  it('puts a first name in for {first_name} as it is', () => {
    expect(withFirstName('Hi {first_name}, {first_name}!', 'Ma$$ Smith <m@example.com>')).toBe('Hi Ma$$, Ma$$!')
  })

  it('gives a message with nothing written the new signature', () => {
    expect(swapSignature('', undefined, 'Work')).toBe(signatureBlock('Work'))
    expect(swapSignature('\n', '', '')).toBe('')
  })

  it('leaves the text alone when the old signature is gone', () => {
    expect(swapSignature('Hello\n\n-- \nEdited', 'Old', 'New')).toBe('Hello\n\n-- \nEdited')
    expect(swapSignature('Hello\n\n-- \nEdited', undefined, 'New')).toBe('Hello\n\n-- \nEdited')
  })

  it('adds a signature where the old sender had none, above a quote', () => {
    const quote = '\n\nOn Monday, Anna wrote:\n> Hi'
    expect(swapSignature('Hello', undefined, 'New')).toBe(`Hello${signatureBlock('New')}`)
    expect(swapSignature(quote, undefined, 'New')).toBe(`${signatureBlock('New')}${quote}`)
    expect(swapSignature(`Hello${quote}`, undefined, 'New')).toBe(`Hello${signatureBlock('New')}${quote}`)
    expect(swapSignature('Hello', undefined, undefined)).toBe('Hello')
  })

  it('starts a blank draft with the signature', () => {
    expect(blankDraft('a', 'Sig')).toEqual({ accountId: 'a', to: '', cc: '', bcc: '', subject: '', text: '\n\n-- \nSig', attachments: [] })
    expect(blankDraft('a').text).toBe('')
  })
})

describe('replyDraft', () => {
  it('replies to the sender, quoting the message', () => {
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

  it('says whom a reply to a list message reaches, unless the list is asked for', () => {
    const m = message({ list: { id: 'dev.x', name: 'Dev', post: 'dev@x.org' }, replyTo: [{ name: '', address: 'Dev@x.org' }] })
    expect(replyDraft('all', m, account).answering?.list).toEqual({ name: 'Dev', addresses: ['dev@x.org'] })
    expect(replyDraft('list', m, account).answering?.list).toBeUndefined()
  })

  it('replies to the sender, never to the list', () => {
    const desk = { name: 'Desk', address: 'desk@example.com' }
    expect(replyDraft('all', message({ replyTo: [desk] }), account).answering?.sender).toBe('Desk <desk@example.com>')
    const dev = { name: 'Dev', address: 'dev@x.org' }
    const list = { id: 'dev.x', name: 'Dev', post: 'dev@x.org' }
    expect(replyDraft('reply', message({ list, replyTo: [dev] }), account).answering?.sender).toBe('Anna <anna@example.com>')
  })

  it('has no sender to reply to for a list that sends as itself', () => {
    const dev = { name: 'Anna via Dev', address: 'dev@x.org' }
    const m = message({ from: dev, replyTo: [dev], to: [dev], list: { id: 'dev.x', name: 'Dev', post: 'dev@x.org' } })
    expect(replyDraft('reply', m, account).answering).toMatchObject({ sender: '', list: { addresses: ['dev@x.org'] } })
  })

  it('keeps the author’s own Reply-To out of the list’s addresses', () => {
    const m = message({ replyTo: [anna], list: { id: 'dev.x', name: 'Dev', post: 'dev@x.org' } })
    expect(replyDraft('all', m, account).answering?.list?.addresses).toEqual(['dev@x.org'])
  })

  it('names who a reply to your own message goes back to', () => {
    expect(replyDraft('all', message({ from: me }), account).answering?.sender).toBe('Ben <ben@example.com>')
  })

  it('answers and forwards encrypted mail encrypted', () => {
    const secret = message({ security: { encrypted: { ok: true } } })
    const certified = { ...account, smime: { addresses: ['me@example.com'], sign: true } }
    expect(replyDraft('reply', secret, certified).encrypt).toBe(true)
    expect(forwardDraft(secret, certified).encrypt).toBe(true)
    expect(replyDraft('reply', secret, account).encrypt).toBeUndefined()
    expect(replyDraft('reply', message(), certified).encrypt).toBeUndefined()
  })

  it('does not add Re: or Fwd: twice, whatever their case', () => {
    expect(replyDraft('reply', message({ subject: 'RE: Lunch' }), account).subject).toBe('RE: Lunch')
    expect(replyDraft('all', message({ subject: 're: Lunch' }), account).subject).toBe('re: Lunch')
    expect(forwardDraft(message({ subject: 'FWD: Lunch' }), account).subject).toBe('FWD: Lunch')
  })

  it('does not stack Re: or Fwd: on German prefixes', () => {
    for (const subject of ['AW: Lunch', 'Antwort: Lunch', 'SV: Lunch', 'Re[2]: Lunch', 'Re : Lunch']) expect(replyDraft('reply', message({ subject }), account).subject).toBe(subject)
    for (const subject of ['WG: Lunch', 'FW: Lunch', 'TR: Lunch']) expect(forwardDraft(message({ subject }), account).subject).toBe(subject)
    expect(replyDraft('reply', message({ subject: 'WG: Lunch' }), account).subject).toBe('Re: WG: Lunch')
    expect(forwardDraft(message({ subject: 'AW: Lunch' }), account).subject).toBe('Fwd: AW: Lunch')
    expect(replyDraft('reply', message({ subject: 'Reunion' }), account).subject).toBe('Re: Reunion')
  })

  it('answers the Reply-To address over the sender', () => {
    const draft = replyDraft('reply', message({ replyTo: [{ name: 'List', address: 'list@example.com' }] }), account)
    expect(draft.to).toBe('List <list@example.com>')
  })

  it('writes again to the recipients when answering your own message', () => {
    const me = { name: 'Me', address: 'ME@example.com' }
    expect(replyDraft('reply', message({ from: me, to: [ben, me, carla], cc: [] }), account).to).toBe('Ben <ben@example.com>, carla@example.com')
    expect(replyDraft('reply', message({ from: me, to: [me], cc: [] }), account).to).toBe('Me <ME@example.com>')
  })

  it('copies everyone else on reply all', () => {
    const draft = replyDraft('all', message({ cc: [carla, { name: 'Anna again', address: 'ANNA@example.com' }] }), account)
    expect(draft.to).toBe('Anna <anna@example.com>')
    expect(draft.cc).toBe('Ben <ben@example.com>, carla@example.com')
  })

  it('replies to the list at its List-Post address', () => {
    const draft = replyDraft('list', message({ list: { id: 'lunch.example.com', name: 'Lunch club', post: 'lunch@example.com' }, replyTo: [anna] }), account)
    expect(draft).toMatchObject({ to: 'Lunch club <lunch@example.com>', cc: '', subject: 'Re: Lunch', inReplyTo: '<2@x>' })
  })

  it('replies to the group address it came through', () => {
    const team = { name: 'Team', address: 'team@example.com' }
    const draft = replyDraft('list', message({ to: [team], cc: [carla] }), account, undefined, undefined, undefined, { group: team })
    expect(draft).toMatchObject({ to: 'Team <team@example.com>', cc: '' })
  })

  it('leaves out group members on reply all', () => {
    const team = { name: 'Team', address: 'team@example.com' }
    const draft = replyDraft('all', message({ to: [team, ben], cc: [carla] }), account, undefined, undefined, undefined, { members: new Set(['ben@example.com']) })
    expect(draft.cc).toBe('Team <team@example.com>, carla@example.com')
  })

  it('leaves out a person with no address on reply all', () => {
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
    const draft = forwardDraft(m, account, 'Sig')
    expect(draft.subject).toBe('Fwd: Lunch')
    expect(draft.to).toBe('')
    expect(draft.cc).toBe('')
    expect(draft.inReplyTo).toBeUndefined()
    expect(draft.references).toBeUndefined()
    expect(draft.text).toBe('\n\n-- \nSig')
    expect(draft.quote).toBe(
      `<p>---------- Forwarded message ----------<br>From: Anna &lt;anna@example.com&gt;<br>Date: ${when(m)}<br>Subject: Lunch<br>To: Me &lt;me@example.com&gt;, Ben &lt;ben@example.com&gt;<br>Cc: carla@example.com</p><div style="white-space:pre-wrap">Line one\nLine two</div>`,
    )
  })

  it('quotes formatted mail as HTML in a blockquote', () => {
    const m = message({ html: '<html><head><style>p { color: red }</style></head><body><p>Lunch at <b>noon</b>?</p></body></html>' })
    const draft = replyDraft('reply', m, account, 'Sig')
    expect(draft.text).toBe('\n\n-- \nSig')
    expect(draft.quote).toMatch(
      new RegExp(`^<p>On ${when(m).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, Anna &lt;anna@example.com&gt; wrote:</p><blockquote type="cite" style="[^"]+"><p>Lunch at <b>noon</b>\\?</p></blockquote>$`),
    )
  })

  it('forwards formatted mail as its HTML under the header', () => {
    const m = message({ html: '<p>Lunch at <b>noon</b>?</p>', cc: [] })
    const draft = forwardDraft(m, account)
    expect(draft.text).toBe('')
    expect(draft.quote).toBe(
      `<p>---------- Forwarded message ----------<br>From: Anna &lt;anna@example.com&gt;<br>Date: ${when(m)}<br>Subject: Lunch<br>To: Me &lt;me@example.com&gt;, Ben &lt;ben@example.com&gt;</p><p>Lunch at <b>noon</b>?</p>`,
    )
  })

  it('quotes only the text chosen', () => {
    const m = message({ text: 'Line one\nLine two\nLine three' })
    expect(replyDraft('reply', m, account, undefined, undefined, 'Line two\nLine three').text).toBe(`\n\nOn ${when(m)}, Anna <anna@example.com> wrote:\n> Line two\n> Line three`)
    const formatted = message({ html: '<p>Lunch at <b>noon</b>?</p><p>Bring <i>cake</i></p>' })
    const draft = replyDraft('reply', formatted, account, undefined, undefined, 'Bring cake & <tea>')
    expect(draft.quote).toMatch(/<blockquote type="cite" style="[^"]+"><div style="white-space:pre-wrap">Bring cake &amp; &lt;tea&gt;<\/div><\/blockquote>$/)
    expect(draft.quote).not.toContain('noon')
  })

  it('quotes and forwards plain text as written', () => {
    const lines = ['2. Mai passt', '*wichtig*', '# 3 Leute', '- ja', '> nein', '__init__ und C:\\_x', 'Siehe https://example.com/_a_ und ~~so~~ [1](2)']
    const m = message({ from: { name: '1. FC *Anna*', address: 'anna@example.com' }, subject: '**Lunch**', text: lines.join('\n') })
    for (const [kind, draft] of Object.entries({ reply: replyDraft('reply', m, account), forward: forwardDraft(m, account) })) {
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

describe('{first_name}', () => {
  it('is the first name of the first recipient', () => {
    expect(withFirstName('{first_name}', 'Anna Schmidt <anna@example.com>, ben@example.com')).toBe('Anna')
    expect(withFirstName('{first_name}', 'anna.schmidt@example.com')).toBe('Anna')
    expect(withFirstName('{first_name}', '"Weber, Jonas" <jonas@example.com>, anna@example.com')).toBe('Jonas')
  })
})

describe('identities', () => {
  const identities: Identity[] = [
    { name: 'Me', email: 'me@example.com', source: 'account' },
    { name: 'Me', email: 'me@alias.com', source: 'google' },
    { name: 'Sales', email: 'sales@example.com', source: 'manual' },
  ]
  const yours = { isOwn: ownBy(identities.map((i) => i.email)) }

  it('answers from the address a message was sent to', () => {
    expect(identityFor(message({ to: [ben], cc: [{ name: '', address: 'Sales@Example.com' }] }), account, identities)).toBe('sales@example.com')
    expect(identityFor(message({ to: [{ name: '', address: 'me@alias.com' }, { name: '', address: 'sales@example.com' }] }), account, identities)).toBe('me@alias.com')
  })

  it('answers from the address a message was delivered to', () => {
    expect(identityFor(message({ to: [ben], deliveredTo: { address: 'sales@example.com' } }), account, identities)).toBe('sales@example.com')
  })

  it('answers your own message from the address it was from', () => {
    expect(identityFor(message({ from: { name: 'Sales', address: 'sales@example.com' }, to: [anna] }), account, identities)).toBe('sales@example.com')
  })

  it('leaves the account’s own address to the account', () => {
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
    const m = message({ to: [me, alias, ben], cc: [sales, { name: 'Ben', address: 'BEN@example.com' }, carla, carla] })
    expect(identityFor(m, account, identities)).toBeUndefined()
    const draft = replyAs('all', m, account, identities, {}, undefined, yours)
    expect(draft.to).toBe('Anna <anna@example.com>')
    expect(draft.cc).toBe('Ben <ben@example.com>, carla@example.com')
  })

  it('answers shared-folder mail as that mailbox, unless it went to another of your addresses', () => {
    const team = { name: '', email: 'team@example.com', source: 'shared' as const }
    const m = message({ to: [ben] })
    expect(replyAs('reply', m, account, [...identities, team], {}, undefined, yours, 'Team@example.com')).toMatchObject({ from: 'team@example.com' })
    expect(replyAs('reply', m, account, [...identities, team], {}, undefined, yours, 'other@example.com')).not.toHaveProperty('from')
    expect(replyAs('reply', m, account, [...identities, team], {}, undefined, yours)).not.toHaveProperty('from')
    const toSales = message({ to: [{ name: 'Sales', address: 'sales@example.com' }] })
    expect(replyAs('reply', toSales, account, [...identities, team], {}, undefined, yours, 'team@example.com')).toMatchObject({ from: 'sales@example.com' })
  })

  it('leaves the user’s other accounts out of reply all', () => {
    const work = { name: 'Me', address: 'Me@Work.example' }
    const draft = replyDraft('all', message({ cc: [work, carla] }), account, undefined, undefined, undefined, { isOwn: ownBy(['me@example.com', 'me@work.example']) })
    expect(draft.cc).toBe('Ben <ben@example.com>, carla@example.com')
  })

  it('answers your own message from an alias to its recipients', () => {
    const m = message({ from: { name: 'Me', address: 'me@alias.com' }, to: [ben], cc: [me, carla] })
    const draft = replyAs('all', m, account, identities, {}, undefined, yours)
    expect(draft).toMatchObject({ from: 'me@alias.com', to: 'Ben <ben@example.com>', cc: 'carla@example.com' })
  })

  it('replies from the identity a message went to', () => {
    const m = message({ to: [{ name: 'Sales', address: 'Sales@example.com' }] })
    const draft = replyAs('reply', m, account, identities, { me: 'Me', 'me sales@example.com': 'Sales team' }, undefined, yours)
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

describe('forwarding a whole conversation', () => {
  const first = message({ subject: 'Lunch', text: 'Friday?', messageId: '<1@x>', date: '2026-10-20T10:00:00.000Z' })
  const second = message({ subject: 'Re: Lunch', from: me, to: [anna], cc: [], text: 'Noon works.', messageId: '<2@x>', date: '2026-10-20T11:00:00.000Z' })

  it('passes on every message, oldest first', () => {
    const draft = forwardAllDraft([first, second], account, 'Sig')
    expect(draft.subject).toBe('Fwd: Re: Lunch')
    expect(draft.forwarding).toBe('<2@x>')
    expect(draft.to).toBe('')
    expect(draft.text).toBe('\n\n-- \nSig')
    expect(draft.quote).toBe(
      '<p>---------- Forwarded conversation ----------<br>Subject: Re: Lunch</p>' +
        `<p>From: Anna &lt;anna@example.com&gt;<br>Date: ${when(first)}<br>Subject: Lunch<br>To: Me &lt;me@example.com&gt;, Ben &lt;ben@example.com&gt;<br>Cc: carla@example.com</p><div style="white-space:pre-wrap">Friday?</div><hr>` +
        `<p>From: Me &lt;me@example.com&gt;<br>Date: ${when(second)}<br>Subject: Re: Lunch<br>To: Anna &lt;anna@example.com&gt;</p><div style="white-space:pre-wrap">Noon works.</div>`,
    )
  })

  it('passes on the text of a message with blank HTML', () => {
    const blank = message({ html: '<html><body></body></html>', text: 'Friday?' })
    expect(forwardDraft(blank, account).quote).toContain('Friday?')
    expect(forwardAllDraft([blank, second], account).quote).toContain('Friday?')
  })

  it('passes it on formatted where one message is', () => {
    const draft = forwardAllDraft([first, { ...second, html: '<html><body><p>Noon <b>works</b>.</p></body></html>' }], account)
    expect(draft.text).toBe('')
    expect(draft.quote).toContain('<div style="white-space:pre-wrap">Friday?</div><hr><p>From: Me &lt;me@example.com&gt;')
    expect(draft.quote).toMatch(/<p>Noon <b>works<\/b>\.<\/p>$/)
  })
})
