import { describe, expect, it } from 'vitest'
import { forwardDraft, replyDraft } from './drafts'
import { signatureBlock } from './signatures'
import { mentionsAttachment, ownText } from './forgotten'
import { setLanguage } from '../i18n'
import type { Account } from '../../../server/api/accounts.ts'
import type { Message } from '../../../server/api/mail.ts'

const account: Account = { id: 'me', kind: 'password', name: 'Me', email: 'me@example.com' }
const message = (fields: Partial<Message> = {}): Message => ({
  subject: 'Report',
  from: { name: 'Anna', address: 'anna@example.com' },
  replyTo: [],
  to: [{ name: 'Me', address: 'me@example.com' }],
  cc: [],
  date: '2026-10-20T10:00:00.000Z',
  messageId: '<1@x>',
  references: [],
  html: null,
  text: 'Please find the report attached.\nIt is in the attachment.',
  attachments: [],
  unsubscribe: 'none',
  ...fields,
})

describe('mentionsAttachment', () => {
  it('uses the language of the draft', () => {
    expect(mentionsAttachment('Vous trouverez le document en pièce jointe.')).toBe(true)
    expect(mentionsAttachment('Segue o documento em anexo.')).toBe(true)
    expect(mentionsAttachment('ファイルを添付しました。')).toBe(true)
    expect(
      mentionsAttachment('FYI\n\n---------- Message transféré ----------\nVous trouverez le document en pièce jointe.'),
    ).toBe(false)
  })

  it.each([
    'I have attached the slides.',
    "I've attached the slides.",
    'See attached.',
    'The attachment has the numbers.',
    'Two attachments this time',
    "I'll attach it below",
    'Attaching the contract',
    'Please find enclosed the invoice.',
    'Anbei die Folien.',
    'Die Zahlen sind im Anhang.',
    'Ich habe dir die Datei angehängt.',
    'Siehe Anlage',
    'In der Anlage findest du den Vertrag.',
    'ANBEI DAS PROTOKOLL',
    'Beigefügt findest du das Angebot.',
    'Die Anhänge kommen gleich.',
    'Ich hänge dir die Liste an – siehe Anhang',
  ])('notices "%s"', (text) => {
    expect(mentionsAttachment(text)).toBe(true)
  })

  it.each([
    'See you tomorrow.',
    'The detached house is lovely.',
    'Our closing date moves.',
    'Die Anlage im Keller ist kaputt.',
    'Wir sehen uns bei der Anhörung.',
    'Attachés from the embassy came along.',
    '',
  ])('leaves "%s" alone', (text) => {
    expect(mentionsAttachment(text)).toBe(false)
  })

  it('ignores the signature', () => {
    const scanned = signatureBlock('Me\nAttachments are scanned for viruses.')
    expect(mentionsAttachment(`Thanks!${scanned}`, scanned)).toBe(false)
    expect(mentionsAttachment(`See attached.${signatureBlock('Me')}`, signatureBlock('Me'))).toBe(true)
  })

  it('notices what is written below the signature and the quote', () => {
    const { text } = replyDraft('reply', message(), account, 'Me')
    expect(mentionsAttachment(`${text}\n\nI have attached the log.`, signatureBlock('Me'))).toBe(true)
    expect(mentionsAttachment(`${text}\n\nThanks for the log.`, signatureBlock('Me'))).toBe(false)
  })

  it('ignores a plain-text reply’s quote', () => {
    const draft = replyDraft('reply', message(), account, 'Me')
    expect(mentionsAttachment(draft.text)).toBe(false)
    expect(mentionsAttachment(`Thanks, got it.${draft.text}`)).toBe(false)
    expect(mentionsAttachment(`Here is mine attached.${draft.text}`)).toBe(true)
    expect(mentionsAttachment('Thanks\n\nAnna wrote about the attachment:\n> Here it is')).toBe(false)
  })

  it('ignores a reply’s quote without a signature too', () => {
    expect(mentionsAttachment(replyDraft('reply', message(), account).text)).toBe(false)
  })

  it('ignores a forwarded message', () => {
    expect(mentionsAttachment(forwardDraft(message(), account).text)).toBe(false)
    expect(mentionsAttachment(forwardDraft(message(), account, 'Me').text)).toBe(false)
    expect(mentionsAttachment(`FYI, see attached.${forwardDraft(message(), account).text}`)).toBe(true)
  })

  it('ignores a quoted reply and forward in German', () => {
    setLanguage('de')
    try {
      const reply = replyDraft('reply', message(), account, 'Me')
      expect(reply.text).toContain('schrieb Anna <anna@example.com>:')
      expect(mentionsAttachment(reply.text)).toBe(false)
      const forward = forwardDraft(message(), account)
      expect(forward.quote).toContain('Weitergeleitete Nachricht')
      expect(mentionsAttachment(forward.text)).toBe(false)
      expect(mentionsAttachment(`Anbei zur Info.${forward.text}`)).toBe(true)
    } finally {
      setLanguage('en')
    }
  })

  it('ignores the names of images put in the text', () => {
    expect(mentionsAttachment('Look: ![attachment.png](cid:1@dispatch)')).toBe(false)
  })
})

describe('ownText', () => {
  it('keeps what was written between quotes', () => {
    expect(ownText('> Lunch?\nYes\n> Where?\nThe usual')).toBe('Yes\nThe usual')
  })
})
