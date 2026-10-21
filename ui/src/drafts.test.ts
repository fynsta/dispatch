import { describe, expect, it } from 'vitest'
import type { Account, Message } from './api'
import { blankDraft, replyDraft, signatureBlock, swapSignature } from './drafts'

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

  it('leaves the text alone when the old signature is gone or there was none', () => {
    expect(swapSignature('Hello\n\n-- \nEdited', 'Old', 'New')).toBe('Hello\n\n-- \nEdited')
    expect(swapSignature('Hello', undefined, 'New')).toBe('Hello')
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
      attachments: [],
    })
  })

  it('does not add Re: or Fwd: twice, whatever their case', () => {
    expect(replyDraft('reply', message({ subject: 'RE: Lunch' }), account).subject).toBe('RE: Lunch')
    expect(replyDraft('all', message({ subject: 're: Lunch' }), account).subject).toBe('re: Lunch')
    expect(replyDraft('forward', message({ subject: 'FWD: Lunch' }), account).subject).toBe('FWD: Lunch')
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
    expect(draft.text).toBe(
      `\n\n-- \nSig\n\n---------- Forwarded message ----------\nFrom: Anna <anna@example.com>\nDate: ${when(m)}\nSubject: Lunch\nTo: Me <me@example.com>, Ben <ben@example.com>\n\nLine one\nLine two`,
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

  it('starts without a signature when the account has none', () => {
    const m = message({ text: 'Hi' })
    expect(replyDraft('reply', m, account).text).toBe(`\n\nOn ${when(m)}, Anna <anna@example.com> wrote:\n> Hi`)
  })
})
