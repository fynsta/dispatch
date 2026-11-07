import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { delivered, MAILPIT, serversReady, testAccount } from '../../test/mail-servers.ts'
import { quoteOf } from './drafts.ts'
import * as smtp from './send.ts'
import * as connections from './connections.ts'
import * as finding from './finding.ts'
import * as mailMessages from './messages.ts'
import * as drafts from './drafts.ts'

let account

beforeAll(async () => {
  await serversReady()
  account = testAccount()
})

afterAll(() => connections.forget(account.id))

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const quote = '<p>Anna wrote:</p><blockquote type="cite"><p>Lunch at <b>noon</b>, <i>not</i> one?</p></blockquote>'
const draft = (subject) => ({
  accountId: account.id,
  to: 'anna@example.com',
  cc: '',
  bcc: '',
  subject,
  text: 'Yes, **noon** works:\n\n- bread\n- [the menu](https://example.com/menu)\n\n![table.png](cid:table@dispatch)\n\n-- \nMe',
  quote,
  attachments: [{ filename: 'table.png', contentType: 'image/png', content: png.toString('base64'), size: png.length, cid: 'table@dispatch' }],
})

describe('formatted mail against Dovecot and Mailpit', () => {
  it('arrives as HTML beside plain text, its image inline and the quote formatted', async () => {
    await smtp.send(account, draft('Re: Lunch'))
    const [{ ID }] = await delivered('subject:"Re: Lunch"')
    const message = await (await fetch(`${MAILPIT}/api/v1/message/${ID}`)).json()
    expect(message.HTML).toContain('Yes, <strong>noon</strong> works:')
    expect(message.HTML).toContain('<ul><li>bread</li><li><a href="https://example.com/menu">the menu</a></li></ul>')
    expect(message.HTML).toContain('<img src="cid:table@dispatch" alt="table.png"')
    expect(message.HTML).toContain('<blockquote type="cite"><p>Lunch at <b>noon</b>, <i>not</i> one?</p></blockquote>')
    expect(message.Text.replace(/\r\n/g, '\n').trim()).toBe('Yes, noon works:\n\n- bread\n- the menu <https://example.com/menu>\n\n[table.png]\n\n-- \nMe\n\nAnna wrote:\n\n> Lunch at noon, not one?')
    expect(message.Inline).toMatchObject([{ ContentID: 'table@dispatch', ContentType: 'image/png' }])
    expect(message.Attachments).toEqual([])

    // The copy in Sent shows the same, with the image in place.
    const [sent] = (await finding.page(account, 'Sent')).messages
    const parsed = await mailMessages.message(account, 'Sent', sent.uid)
    expect(parsed.html).toContain('<strong>noon</strong>')
    expect(parsed.html).toContain(`src="data:image/png;base64,${png.toString('base64')}"`)
  })

  it('keeps a draft as Markdown, with its image and the original it quotes', async () => {
    const { uid } = await drafts.saveDraft(account, await smtp.compose(account, draft('Draft'), { forDrafts: true }))
    const parsed = await mailMessages.message(account, 'Drafts', uid)
    expect(parsed.text.trim()).toBe(draft('Draft').text)
    expect(quoteOf(parsed.html)).toBe(quote)
    expect(parsed.attachments.map((a) => [a.cid, a.related])).toEqual([['table@dispatch', true]])
  })
})
