import { simpleParser } from 'mailparser'
import { createServer } from 'node:net'
import nodemailer from 'nodemailer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import { anchor, authority } from '../../test/smime.ts'
import { listAccounts, saveAccount } from '../accounts/accounts.ts'
import * as graph from '../accounts/graph.ts'
import * as oauth from '../accounts/oauth.ts'
import { savePgp, saveSmime } from '../trust/own-keys.ts'
import { setSecret } from '../secrets.ts'
import { updateSettings } from '../settings.ts'
import { learn, learnKey } from '../trust/keys.ts'
import * as pgp from '../trust/pgp.ts'
import { coverNote, isLocked } from '../trust/protect.ts'
import { open, readIdentity } from '../trust/smime.ts'

import * as drafts from './drafts.ts'
import { compose, deliver, largest, send, verify } from './send.ts'
import { PROVIDER_LARGEST } from './providers.ts'

vi.mock('nodemailer', { spy: true })
vi.mock('./drafts.ts', { spy: true })
vi.mock('../accounts/oauth.ts', { spy: true })
vi.mock('../accounts/graph.ts', { spy: true })

const transport = { sendMail: vi.fn(async () => ({})), verify: vi.fn(async () => true) }
const { createTransport } = nodemailer
const { saveToSent } = drafts
const { accessToken } = oauth
const { sendMime } = graph

const draft = (fields = {}) => ({ to: 'Anna <anna@example.com>', cc: '', bcc: '', subject: 'Hello', text: 'Hi Anna', attachments: [], ...fields })

function account(fields = {}) {
  const saved = saveAccount({
    kind: 'password',
    name: 'Me Myself',
    email: 'me@example.com',
    username: 'login-name',
    imap: { host: 'imap.example.com', port: 993 },
    smtp: { host: 'smtp.example.com', port: 465 },
    ...fields,
  })
  setSecret(saved.id, 'pass')
  return saved
}

beforeEach(() => {
  vi.clearAllMocks()
  standIn(nodemailer, { createTransport: () => transport })
  standIn(drafts, { saveToSent: async () => {} })
  standIn(oauth, { accessToken: async () => 'access-token' })
  standIn(graph, { sendMime: async () => {} })
})
afterEach(() => resetData())

describe('compose', () => {
  describe('signed', () => {
    const ca = authority()
    const me = readIdentity(ca.person('Me Myself', 'me@example.com').p12(''), '')

    it('signs a message with the account’s certificate, so it opens as from the account, unchanged', async () => {
      const mine = account()
      saveSmime(mine.id, me)
      const raw = await compose(mine, draft({ sign: true, text: 'Hi Anna,  \n**see** you   ' }))
      expect(raw.toString()).toContain('Content-Type: multipart/signed; protocol="application/pkcs7-signature"')
      const { source, security } = await open(raw, { anchors: [anchor(ca)] })
      expect(security.signed).toEqual({ address: 'me@example.com', name: 'Me Myself', ok: true })
      expect((await simpleParser(source)).text).toBe('Hi Anna,\nsee you')
    })

    it('signs a message whose lines all end with CRLF, as servers pass it on, so its signature survives the way there', async () => {
      const mine = account()
      saveSmime(mine.id, me)
      const raw = await compose(mine, draft({ sign: true, text: 'Thanks Lena, see you there!\n\n-- \nMe', quote: '<div>On Monday, Lena wrote:<blockquote>Hi,<br>the agenda.</blockquote></div>' }))
      expect(raw.toString()).not.toMatch(/[^\r]\n/)
      expect((await open(raw, { anchors: [anchor(ca)] })).security.signed.ok).toBe(true)
    })

    it('never signs a draft', async () => {
      const mine = account()
      saveSmime(mine.id, me)
      expect((await compose(mine, draft({ sign: true }), { forDrafts: true })).toString()).not.toContain('multipart/signed')
    })

    it('says why it can’t sign: no certificate, or one for another address', async () => {
      await expect(compose(account(), draft({ sign: true }))).rejects.toThrow('me@example.com has no certificate or PGP key to sign with.')
      const other = account({ email: 'other@example.com' })
      saveSmime(other.id, me)
      await expect(compose(other, draft({ sign: true }))).rejects.toThrow('The certificate is for me@example.com, so it can’t sign mail from other@example.com.')
    })
  })

  describe('encrypted', () => {
    const ca = authority()
    const me = readIdentity(ca.person('Me Myself', 'me@example.com').p12(''), '')
    const anna = readIdentity(ca.person('Anna', 'anna@example.com').p12(''), '')
    const ben = readIdentity(ca.person('Ben', 'ben@example.com').p12(''), '')

    it('encrypts to every recipient and to the account, so Sent can be read; signed inside where it is signed', async () => {
      const mine = account()
      saveSmime(mine.id, me)
      learn(anna.certificates[0])
      learn(ben.certificates[0])
      // A secret with hyphens, which base64 never holds, so a key or signature can't spell it by chance.
      const raw = await compose(mine, draft({ cc: 'ben@example.com', encrypt: true, sign: true, text: 'The **code** is Zebra-4711-Okapi' }))
      expect(raw.toString()).toContain('Content-Type: application/pkcs7-mime; smime-type=enveloped-data')
      expect(raw.toString()).not.toContain('Zebra-4711-Okapi')
      expect((await simpleParser(raw)).subject).toBe('Hello')
      for (const keys of [[me], [anna], [ben]]) {
        const { source, security } = await open(raw, { keys, anchors: [anchor(ca)] })
        expect(security).toEqual({ encrypted: { ok: true }, signed: { address: 'me@example.com', name: 'Me Myself', ok: true } })
        expect((await simpleParser(source)).text).toBe('The code is Zebra-4711-Okapi')
      }
    })

    it('sends those in Bcc a copy of their own, so the one to the rest names no certificate of theirs', async () => {
      const mine = account()
      saveSmime(mine.id, me)
      learn(anna.certificates[0])
      learn(ben.certificates[0])
      await send(mine, draft({ bcc: 'ben@example.com', encrypt: true }))
      const [[toAnna], [toBen]] = transport.sendMail.mock.calls
      expect(toAnna.envelope.to).toEqual(['anna@example.com'])
      expect(toBen.envelope.to).toEqual(['ben@example.com'])
      expect((await open(toAnna.raw, { keys: [ben] })).security.encrypted.ok).toBe(false)
      for (const keys of [[me], [anna]]) expect((await open(toAnna.raw, { keys })).security.encrypted.ok).toBe(true)
      expect((await open(toBen.raw, { keys: [ben] })).security.encrypted.ok).toBe(true)
    })

    it('encrypts a draft to the account alone, and doesn’t ask for the recipients’ certificates', async () => {
      const mine = account()
      saveSmime(mine.id, me)
      const raw = await compose(mine, draft({ encrypt: true, text: 'Not yet' }), { forDrafts: true })
      expect(raw.toString()).not.toContain('Not yet')
      expect((await simpleParser((await open(raw, { keys: [me] })).source)).text.trimEnd()).toBe('Not yet')
      expect((await open(raw, { keys: [anna] })).security.encrypted.ok).toBe(false)
    })

    it('says why it can’t encrypt: no certificate of the account’s, or none for a recipient', async () => {
      await expect(compose(account(), draft({ encrypt: true }))).rejects.toThrow('me@example.com has no certificate or PGP key, which encrypted mail needs so you can read it later.')
      const mine = account()
      saveSmime(mine.id, me)
      await expect(compose(mine, draft({ encrypt: true }))).rejects.toThrow('It can’t be encrypted. Dispatch has no certificate for anna@example.com')
    })
  })

  describe('with PGP', () => {
    const mine = () => {
      const saved = account()
      savePgp(saved.id, me)
      return saved
    }
    let me, anna
    beforeEach(async () => {
      me ??= await pgp.generate({ name: 'Me Myself', address: 'me@example.com' })
      anna ??= await pgp.generate({ name: 'Anna', address: 'anna@example.com' })
    })
    const keysFor = (address) => (address === 'me@example.com' ? [me.publicKey] : [])

    it('shows Settings what the key says, without the private key or the public one', () => {
      const saved = account()
      expect(Object.keys(savePgp(saved.id, me)).sort()).toEqual(['addresses', 'created', 'expires', 'fingerprint', 'name', 'sign'])
    })

    it('signs with the account’s key, and carries it in an Autocrypt header', async () => {
      const raw = await compose(mine(), draft({ sign: true }))
      expect(raw.toString()).toContain('protocol="application/pgp-signature"')
      expect((await simpleParser(raw)).headers.get('autocrypt')).toMatch(/^addr=me@example.com; prefer-encrypt=mutual; keydata=/)
      const { security } = await pgp.open(raw, { keysFor })
      expect(security.signed).toEqual({ address: 'me@example.com', name: 'Me Myself', ok: true })
      expect((await pgp.open(raw)).autocrypt.address).toBe('me@example.com')
    })

    it('encrypts to the recipients’ keys and the account’s, signed inside', async () => {
      await learnKey('anna@example.com', anna.publicKey)
      const raw = await compose(mine(), draft({ sign: true, encrypt: true, text: 'The code is Zebra-4711-Okapi' }))
      expect(raw.toString()).toContain('protocol="application/pgp-encrypted"')
      expect(raw.toString()).not.toContain('Zebra-4711-Okapi')
      for (const own of [me, anna]) {
        const { source, security } = await pgp.open(raw, { keys: [own.key], keysFor })
        expect(security).toEqual({ encrypted: { ok: true }, signed: { address: 'me@example.com', name: 'Me Myself', ok: true } })
        expect((await simpleParser(source)).text.trimEnd()).toBe('The code is Zebra-4711-Okapi')
      }
    })

    describe('gossip', () => {
      let ben
      beforeEach(async () => {
        ben ??= await pgp.generate({ name: 'Ben', address: 'ben@example.com' })
        await learnKey('anna@example.com', anna.publicKey)
        await learnKey('ben@example.com', ben.publicKey)
      })

      it('tells each of several recipients the keys of the others, inside what is encrypted', async () => {
        const raw = await compose(mine(), draft({ encrypt: true, to: 'anna@example.com', cc: 'ben@example.com' }))
        expect(raw.toString()).not.toContain('Autocrypt-Gossip')
        const { gossip } = await pgp.open(raw, { keys: [anna.key] })
        expect(gossip.map((g) => g.address).sort()).toEqual(['anna@example.com', 'ben@example.com'])
        expect(gossip.find((g) => g.address === 'ben@example.com').key).toBe((await pgp.readPublicKey(ben.publicKey)).key)
      })

      it('tells nothing of one recipient, or of those in Bcc', async () => {
        const one = await compose(mine(), draft({ encrypt: true, to: 'anna@example.com' }))
        expect((await pgp.open(one, { keys: [anna.key] })).gossip).toEqual([])
        const hidden = await compose(mine(), draft({ encrypt: true, to: 'anna@example.com', bcc: 'ben@example.com' }))
        expect((await pgp.open(hidden, { keys: [anna.key] })).gossip).toEqual([])
      })

      it('sends those in Bcc a copy of their own, so the one to the rest names no key of theirs', async () => {
        await send(mine(), draft({ encrypt: true, to: 'anna@example.com', bcc: 'ben@example.com', text: 'The code is Zebra-4711-Okapi' }))
        const [[toAnna], [toBen]] = transport.sendMail.mock.calls
        expect(transport.sendMail).toHaveBeenCalledTimes(2)
        expect(toAnna.envelope.to).toEqual(['anna@example.com'])
        expect(toBen.envelope.to).toEqual(['ben@example.com'])
        expect(toBen.raw.toString()).not.toMatch(/^Bcc:/im)
        expect((await simpleParser(toBen.raw)).messageId).toBe((await simpleParser(toAnna.raw)).messageId)
        // Who a copy is encrypted to can be read without its key: Ben's is not among those of Anna's copy.
        expect((await pgp.open(toAnna.raw, { keys: [ben.key] })).security.encrypted.ok).toBe(false)
        for (const own of [me, anna]) expect((await pgp.open(toAnna.raw, { keys: [own.key] })).security.encrypted.ok).toBe(true)
        expect((await simpleParser((await pgp.open(toBen.raw, { keys: [ben.key] })).source)).text.trimEnd()).toBe('The code is Zebra-4711-Okapi')
        // Only Anna's copy goes to Sent.
        expect(saveToSent).toHaveBeenCalledTimes(1)
        expect(saveToSent.mock.calls[0][1]).toBe(toAnna.raw)
      })

      it('names only the one in Bcc on their copy, through Microsoft’s Graph, which sends to whom a message names', async () => {
        const saved = account({ kind: 'microsoft' })
        savePgp(saved.id, me)
        await send(saved, draft({ encrypt: true, to: 'anna@example.com', bcc: 'ben@example.com' }))
        const [toAnna, toBen] = await Promise.all(sendMime.mock.calls.map(([, raw]) => simpleParser(raw)))
        expect([toAnna.to?.text, toAnna.bcc?.text]).toEqual(['anna@example.com', undefined])
        expect([toBen.to?.text, toBen.bcc?.text]).toEqual([undefined, 'ben@example.com'])
        expect((await pgp.open(sendMime.mock.calls[0][1], { keys: [ben.key] })).security.encrypted.ok).toBe(false)
      })
    })

    it('encrypts with S/MIME where the account has a certificate too and every recipient one', async () => {
      const saved = mine()
      const ca = authority()
      saveSmime(saved.id, readIdentity(ca.person('Me Myself', 'me@example.com').p12(''), ''))
      learn(readIdentity(ca.person('Anna', 'anna@example.com').p12(''), '').certificates[0])
      await learnKey('anna@example.com', anna.publicKey)
      expect((await compose(saved, draft({ encrypt: true }))).toString()).toContain('application/pkcs7-mime')
    })
  })

  describe('protected with a password', () => {
    it('sends a line saying where the message is, and its text and files in files the password opens', async () => {
      const raw = await compose(
        account(),
        draft({
          text: 'Hi Mira, the **code** is Zebra-4711-Okapi',
          protect: { password: 'ABCD-EFGH-JKLM-NPQR' },
          attachments: [{ filename: 'Budget.xlsx', contentType: 'application/vnd.ms-excel', content: Buffer.from('cells').toString('base64') }],
        }),
      )
      const parsed = await simpleParser(raw)
      expect(parsed.text.trim()).toBe(coverNote({ files: [{}, {}], zipped: ['Budget.xlsx'] }))
      expect(parsed.html).toBe(false)
      expect(raw.toString()).not.toContain('Zebra-4711-Okapi')
      expect(parsed.attachments.map((a) => a.filename)).toEqual(['Message.pdf', 'Files.zip'])
      expect(parsed.attachments.every((a) => isLocked(a.content, a.filename))).toBe(true)
    })

    it('keeps the draft as it was written', async () => {
      const kept = await simpleParser(await compose(account(), draft({ text: 'code Zebra-4711-Okapi', protect: { password: 'x' } }), { forDrafts: true }))
      expect(kept.text.trim()).toBe('code Zebra-4711-Okapi')
      expect(kept.attachments).toEqual([])
    })
  })

  it('writes the message from the account', async () => {
    const parsed = await simpleParser(await compose(account(), draft({ cc: 'Ben <ben@example.com>' })))
    expect(parsed.from.value).toEqual([{ name: 'Me Myself', address: 'me@example.com' }])
    expect(parsed.to.value).toEqual([{ name: 'Anna', address: 'anna@example.com' }])
    expect(parsed.cc.value).toEqual([{ name: 'Ben', address: 'ben@example.com' }])
    expect(parsed.subject).toBe('Hello')
    expect(parsed.text.trim()).toBe('Hi Anna')
  })

  it('sends a reply to plain text as plain text, its original as it was written', async () => {
    const text = 'Passt!\n\nOn Monday, Anna wrote:\n> 2\\. Mai, \\*wichtig\\*, \\_\\_init\\_\\_ and C:\\\\\\_x\n> https://example.com/_a_'
    const raw = await compose(account(), draft({ text }))
    const parsed = await simpleParser(raw)
    expect(parsed.html).toBe(false)
    expect(parsed.text.trim()).toBe('Passt!\n\nOn Monday, Anna wrote:\n> 2. Mai, *wichtig*, __init__ and C:\\_x\n> https://example.com/_a_')
    // A draft keeps the Markdown, which the composer reads back.
    expect((await simpleParser(await compose(account(), draft({ text }), { forDrafts: true }))).text.trim()).toBe(text)
  })

  it('leaves out the Bcc line, unless asked to keep it for a draft', async () => {
    const a = account()
    const sent = (await compose(a, draft({ bcc: 'secret@example.com' }))).toString()
    expect(sent).not.toMatch(/^bcc:/im)
    expect(sent).not.toContain('secret@example.com')
    const kept = await simpleParser(await compose(a, draft({ bcc: 'secret@example.com' }), { keepBcc: true }))
    expect(kept.bcc.value).toEqual([{ name: '', address: 'secret@example.com' }])
  })

  it('attaches files sent as base64', async () => {
    const content = Buffer.from('month,revenue\nJul,10\n')
    const parsed = await simpleParser(
      await compose(account(), draft({ attachments: [{ filename: 'q3.csv', contentType: 'text/csv', content: content.toString('base64'), size: content.length }] })),
    )
    expect(parsed.attachments).toHaveLength(1)
    expect(parsed.attachments[0]).toMatchObject({ filename: 'q3.csv', contentType: 'text/csv' })
    expect(parsed.attachments[0].content.equals(content)).toBe(true)
  })

  it('ties a reply to the messages it answers', async () => {
    const parsed = await simpleParser(await compose(account(), draft({ inReplyTo: '<2@x>', references: ['<1@x>', '<2@x>'] })))
    expect(parsed.inReplyTo).toBe('<2@x>')
    expect(parsed.references).toEqual(['<1@x>', '<2@x>'])
  })

  it('keeps in Drafts, and nowhere else, the reminder and the choice of signing the composer opens it with again', async () => {
    const choices = { remind: '2026-11-02T09:00:00.000Z', sign: false }
    const saved = (await simpleParser(await compose(account(), draft(choices), { forDrafts: true }))).headers
    expect([saved.get('x-dispatch-remind'), saved.get('x-dispatch-sign')]).toEqual(['2026-11-02T09:00:00.000Z', 'no'])
    const sent = (await simpleParser(await compose(account(), draft(choices)))).headers
    expect([sent.has('x-dispatch-remind'), sent.has('x-dispatch-sign')]).toEqual([false, false])
    expect((await simpleParser(await compose(account(), draft(), { forDrafts: true }))).headers.has('x-dispatch-sign')).toBe(false)
  })

  it('says which message a forward passes on, as Apple Mail does, and nothing of the kind otherwise', async () => {
    expect((await simpleParser(await compose(account(), draft({ forwarding: '<2@x>' })))).headers.get('x-forwarded-message-id')).toBe('<2@x>')
    expect((await simpleParser(await compose(account(), draft()))).headers.has('x-forwarded-message-id')).toBe(false)
  })

  it('asks for a read receipt to the address it is from, where the draft says so, and not otherwise', async () => {
    const a = account()
    updateSettings({ identities: { [a.id]: [{ name: 'Support', email: 'help@example.com' }] } })
    const asked = await simpleParser(await compose(a, draft({ receipt: true, from: 'help@example.com' })))
    expect(asked.headers.get('disposition-notification-to').value).toEqual([{ address: 'help@example.com', name: '' }])
    expect((await simpleParser(await compose(a, draft()))).headers.has('disposition-notification-to')).toBe(false)
  })

  it('sends plain text alone when nothing is formatted', async () => {
    const raw = (await compose(account(), draft({ text: 'Hi Anna,\nsee https://example.com\n\n> quoted' }))).toString()
    expect(raw).toMatch(/^Content-Type: text\/plain/m)
    expect(raw).not.toMatch(/text\/html/)
    const parsed = await simpleParser(raw)
    expect(parsed.text.trim()).toBe('Hi Anna,\nsee https://example.com\n\n> quoted')
    expect(parsed.html).toBe(false)
  })

  it('leaves out an image whose Markdown was taken out, when the rest is plain', async () => {
    const image = { filename: 'a.png', contentType: 'image/png', content: 'iVBO', size: 3, cid: 'a@dispatch' }
    expect((await simpleParser(await compose(account(), draft({ attachments: [image] })))).attachments).toEqual([])
  })

  it('sends the Markdown written as HTML, beside plain text made from it', async () => {
    const raw = (await compose(account(), draft({ text: 'Hi **Anna**,\n\n- see [the plan](https://example.com)' }))).toString()
    expect(raw).toMatch(/Content-Type: multipart\/alternative/)
    const parsed = await simpleParser(raw)
    expect(parsed.html).toContain('<p>Hi <strong>Anna</strong>,</p>')
    expect(parsed.html).toContain('<ul><li>see <a href="https://example.com">the plan</a></li></ul>')
    expect(parsed.text.trim()).toBe('Hi Anna,\n\n- see the plan <https://example.com>')
  })

  it('keeps the Markdown as the text of a draft, and its Bcc line', async () => {
    const parsed = await simpleParser(await compose(account(), draft({ text: 'Hi **Anna**', bcc: 'secret@example.com' }), { forDrafts: true }))
    expect(parsed.text.trim()).toBe('Hi **Anna**')
    expect(parsed.html).toContain('<strong>Anna</strong>')
    expect(parsed.bcc.value).toEqual([{ name: '', address: 'secret@example.com' }])
  })

  it('puts the quoted original below what was written, its formatting kept', async () => {
    const quote = '<p>Anna wrote:</p><blockquote><p>Lunch at <b>noon</b>?</p></blockquote>'
    const parsed = await simpleParser(await compose(account(), draft({ text: 'Yes!', quote })))
    expect(parsed.html).toMatch(/<p>Yes!<\/p><\/div><div data-dispatch-quote><p>Anna wrote:<\/p><blockquote><p>Lunch at <b>noon<\/b>\?<\/p><\/blockquote><\/div>$/)
    expect(parsed.text.trim()).toBe('Yes!\n\nAnna wrote:\n\n> Lunch at noon?')
  })

  it('sends images in the text as parts the HTML shows by cid:, and leaves out those taken out of the text', async () => {
    const png = Buffer.from('89504e470d0a1a0a', 'hex')
    const image = (cid) => ({ filename: `${cid}.png`, contentType: 'image/png', content: png.toString('base64'), size: png.length, cid: `${cid}@dispatch` })
    const raw = (await compose(account(), draft({ text: 'Look: ![kept.png](cid:kept@dispatch)', attachments: [image('kept'), image('gone')] }))).toString()
    expect(raw).toMatch(/Content-Type: multipart\/related/)
    expect(raw).toContain('Content-ID: <kept@dispatch>')
    expect(raw).not.toContain('gone@dispatch')
    const parsed = await simpleParser(raw)
    expect(parsed.attachments).toHaveLength(1)
    expect(parsed.attachments[0]).toMatchObject({ cid: 'kept@dispatch', related: true, contentDisposition: 'inline' })
    expect(parsed.attachments[0].content.equals(png)).toBe(true)
    expect(parsed.text.trim()).toBe('Look: [kept.png]')
  })

  it('sends the images of a quoted original as parts of their own', async () => {
    const png = Buffer.from('89504e470d0a1a0a', 'hex')
    const raw = (await compose(account(), draft({ text: 'Nice', quote: `<blockquote><img alt="logo" src="data:image/png;base64,${png.toString('base64')}"></blockquote>` }))).toString()
    expect(raw).not.toContain('data:image/png')
    const parsed = await simpleParser(raw)
    expect(parsed.attachments).toHaveLength(1)
    expect(parsed.attachments[0]).toMatchObject({ contentType: 'image/png', related: true })
    expect(parsed.attachments[0].content.equals(png)).toBe(true)
  })

  it('writes the message from another of the account’s identities', async () => {
    const a = account()
    updateSettings({ identities: { [a.id]: [{ name: 'Support', email: 'Help@example.com' }] } })
    const parsed = await simpleParser(await compose(a, draft({ from: 'help@example.com' })))
    expect(parsed.from.value).toEqual([{ name: 'Support', address: 'help@example.com' }])
  })

  it('will not write a message from an address the account does not have', async () => {
    await expect(compose(account(), draft({ from: 'someone@else.com' }))).rejects.toThrow('someone@else.com is not an address me@example.com can send from.')
  })

  it('writes a message without attachments when the draft has none listed', async () => {
    const { attachments, ...bare } = draft()
    expect((await simpleParser(await compose(account(), bare))).attachments).toEqual([])
  })
})

describe('send', () => {
  it('needs a recipient', async () => {
    await expect(send(account(), draft({ to: '', cc: '', bcc: '' }))).rejects.toThrow('Add at least one recipient.')
    await expect(send(account(), draft({ to: undefined, cc: undefined, bcc: undefined }))).rejects.toThrow('Add at least one recipient.')
    expect(createTransport).not.toHaveBeenCalled()
  })

  it('sends over SMTP with the password to every recipient, Bcc included but not shown, and files a copy in Sent', async () => {
    const a = account()
    await send(a, draft({ to: 'Anna <anna@example.com>, ben@example.com', cc: 'Cleo <cleo@example.com>', bcc: 'dan@example.com' }))
    expect(createTransport).toHaveBeenCalledWith({
      host: 'smtp.example.com',
      port: 465,
      secure: true,
      requireTLS: false,
      ignoreTLS: false,
      auth: { user: 'login-name', pass: 'pass' },
    })
    const [{ envelope, raw }] = transport.sendMail.mock.calls[0]
    expect(envelope).toEqual({ from: 'me@example.com', to: ['anna@example.com', 'ben@example.com', 'cleo@example.com', 'dan@example.com'] })
    expect(raw.toString()).not.toContain('dan@example.com')
    const [[, sent]] = saveToSent.mock.calls
    expect((await simpleParser(sent)).bcc.value).toEqual([{ name: '', address: 'dan@example.com' }])
    expect(sent.toString().replace(/^Bcc: .*\r\n/m, '')).toBe(raw.toString())
  })

  it('sends to each address once, whatever its case, where it first shows: To before Cc before Bcc', async () => {
    await send(account(), draft({ to: 'Anna <anna@example.com>, ANNA@example.com', cc: 'anna@Example.com, "Weber, Ben" <ben@example.com>', bcc: 'Ben@example.com, dan@example.com' }))
    const [{ envelope, raw }] = transport.sendMail.mock.calls[0]
    expect(envelope.to).toEqual(['anna@example.com', 'ben@example.com', 'dan@example.com'])
    const sent = await simpleParser(raw)
    expect(sent.to.value).toEqual([{ name: 'Anna', address: 'anna@example.com' }])
    expect(sent.cc.value).toEqual([{ name: 'Weber, Ben', address: 'ben@example.com' }])
    const [[, filed]] = saveToSent.mock.calls
    expect((await simpleParser(filed)).bcc.value).toEqual([{ name: '', address: 'dan@example.com' }])
  })

  it('files a signed message in Sent with its Bcc line, outside what is signed, so its signature still holds', async () => {
    const ca = authority()
    const a = account()
    saveSmime(a.id, readIdentity(ca.person('Me Myself', 'me@example.com').p12(''), ''))
    await send(a, draft({ sign: true, bcc: 'Dän <dan@example.com>' }))
    const [{ raw }] = transport.sendMail.mock.calls[0]
    expect(raw.toString()).not.toContain('dan@example.com')
    const [[, sent]] = saveToSent.mock.calls
    expect((await simpleParser(sent)).bcc.value).toEqual([{ name: 'Dän', address: 'dan@example.com' }])
    expect((await open(sent, { anchors: [anchor(ca)] })).security.signed.ok).toBe(true)
  })

  it('resolves to the Message-ID it went with, chosen for it, and why it isn’t in Sent if it isn’t', async () => {
    const went = await send(account(), draft())
    expect(went).toEqual({ messageId: expect.stringMatching(/^<[\w-]+@example\.com>$/) })
    expect((await simpleParser(transport.sendMail.mock.calls[0][0].raw)).messageId).toBe(went.messageId)
    saveToSent.mockRejectedValueOnce(new Error('Folder full'))
    expect(await send(account(), draft({ messageId: '<mine@example.com>' }))).toEqual({ messageId: '<mine@example.com>', unsaved: new Error('Folder full') })
  })

  it('files a message without Bcc in Sent as it went', async () => {
    const a = account()
    await send(a, draft())
    const [{ raw }] = transport.sendMail.mock.calls[0]
    expect(saveToSent).toHaveBeenCalledWith(a, raw)
  })

  it('sends a message already made without a copy in Sent, where asked to, as a read receipt goes', async () => {
    const a = account()
    await deliver(a, Buffer.from('Subject: Read: Hi\r\n\r\nRead'), { from: 'me@example.com', recipients: ['anna@example.com'], toSent: false })
    expect(transport.sendMail.mock.calls[0][0].envelope).toEqual({ from: 'me@example.com', to: ['anna@example.com'] })
    expect(saveToSent).not.toHaveBeenCalled()
  })

  it('sends from an identity with its address as the envelope sender, and files that copy in Sent', async () => {
    const a = account()
    updateSettings({ identities: { [a.id]: [{ name: 'Support', email: 'help@example.com' }] } })
    await send(a, draft({ from: 'help@example.com' }))
    const [{ envelope, raw }] = transport.sendMail.mock.calls[0]
    expect(envelope.from).toBe('help@example.com')
    expect(createTransport.mock.calls[0][0].auth).toEqual({ user: 'login-name', pass: 'pass' })
    expect((await simpleParser(raw)).from.value).toEqual([{ name: 'Support', address: 'help@example.com' }])
    expect(saveToSent).toHaveBeenCalledWith(a, raw)
  })

  it('sends from the account’s own address, however it was typed, when a draft opened again has it in lower case', async () => {
    const a = account({ email: 'Me.Myself@Example.com' })
    await send(a, draft({ from: 'me.myself@example.com' }))
    const [{ envelope, raw }] = transport.sendMail.mock.calls[0]
    expect(envelope.from).toBe('Me.Myself@Example.com')
    expect((await simpleParser(raw)).from.value[0].name).toBe('Me Myself')
  })

  it('logs in with the address when there is no username', async () => {
    await send(account({ username: '' }), draft())
    expect(createTransport.mock.calls[0][0].auth).toEqual({ user: 'me@example.com', pass: 'pass' })
  })

  it('requires STARTTLS on any port but 465', async () => {
    await send(account({ smtp: { host: 'smtp.example.com', port: 587 } }), draft())
    expect(createTransport.mock.calls[0][0]).toMatchObject({ secure: false, requireTLS: true, ignoreTLS: false })
  })

  it('allows plain text to a server on this Mac', async () => {
    await send(account({ smtp: { host: 'localhost', port: 31025 } }), draft())
    expect(createTransport.mock.calls[0][0]).toMatchObject({ secure: false, requireTLS: false, ignoreTLS: true })
  })

  describe('Gmail', () => {
    const gmailAccount = () => account({ kind: 'google', email: 'me@gmail.com', smtp: { host: 'smtp.gmail.com', port: 465 } })
    const respond = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    // What was posted to Gmail's upload URL: its metadata and the message.
    function upload(init) {
      const boundary = init.headers['content-type'].match(/boundary=(\S+)/)[1]
      const [, metadata, message] = Buffer.from(init.body).toString().split(`--${boundary}`)
      return { metadata: JSON.parse(metadata.split('\r\n\r\n')[1]), raw: Buffer.from(message.slice(message.indexOf('\r\n\r\n') + 4, -2)) }
    }
    let fetch
    beforeEach(() => {
      fetch = vi.fn(async () => respond(200, { id: 'm1', threadId: 't1', labelIds: ['SENT'] }))
      vi.stubGlobal('fetch', fetch)
    })
    afterEach(() => vi.unstubAllGlobals())

    it('sends through Gmail’s API over HTTPS, the Bcc line kept for Gmail to read, and leaves the Sent copy to Gmail', async () => {
      const a = gmailAccount()
      await send(a, draft({ bcc: 'dan@example.com' }))
      expect(accessToken).toHaveBeenCalledWith(a)
      const [url, init] = fetch.mock.calls[0]
      expect(url).toBe('https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=multipart')
      expect(init.headers.authorization).toBe('Bearer access-token')
      expect(init.headers['content-type']).toMatch(/^multipart\/related; boundary=/)
      const { metadata, raw } = upload(init)
      expect(metadata).toEqual({})
      const parsed = await simpleParser(raw)
      expect(parsed.bcc.value).toEqual([{ name: '', address: 'dan@example.com' }])
      expect(parsed.text.trim()).toBe('Hi Anna')
      expect(createTransport).not.toHaveBeenCalled()
      expect(saveToSent).not.toHaveBeenCalled()
    })

    it('sends a reply into the conversation of the message it answers, found by its Message-ID', async () => {
      fetch.mockResolvedValueOnce(respond(200, { messages: [{ id: 'orig', threadId: '18c0ffee' }], resultSizeEstimate: 1 }))
      await send(gmailAccount(), draft({ subject: 'Re: Hello', inReplyTo: '<orig@example.com>', references: ['<orig@example.com>'] }))
      const lookup = new URL(fetch.mock.calls[0][0])
      expect(lookup.pathname).toBe('/gmail/v1/users/me/messages')
      expect(lookup.searchParams.get('q')).toBe('rfc822msgid:orig@example.com')
      const { metadata, raw } = upload(fetch.mock.calls[1][1])
      expect(metadata).toEqual({ threadId: '18c0ffee' })
      expect((await simpleParser(raw)).inReplyTo).toBe('<orig@example.com>')
    })

    it('still sends a reply when its conversation is not found, or the lookup fails', async () => {
      fetch.mockResolvedValueOnce(respond(200, { resultSizeEstimate: 0 }))
      await send(gmailAccount(), draft({ inReplyTo: '<gone@example.com>' }))
      expect(upload(fetch.mock.calls[1][1]).metadata).toEqual({})
      fetch.mockClear()
      fetch.mockResolvedValueOnce(respond(500, { error: { message: 'Backend Error' } }))
      await send(gmailAccount(), draft({ inReplyTo: '<gone@example.com>' }))
      expect(upload(fetch.mock.calls[1][1]).metadata).toEqual({})
    })

    it('resolves to the Message-ID Gmail gave the message, as Gmail replaces the one it was sent with', async () => {
      fetch.mockResolvedValueOnce(respond(200, { id: 'm1', threadId: 't1', labelIds: ['SENT'] }))
      fetch.mockResolvedValueOnce(respond(200, { id: 'm1', payload: { headers: [{ name: 'Message-Id', value: '<CAP8vNLq@mail.gmail.com>' }] } }))
      expect(await send(gmailAccount(), draft({ messageId: '<mine@gmail.com>' }))).toEqual({ messageId: '<CAP8vNLq@mail.gmail.com>' })
      const read = new URL(fetch.mock.calls[1][0])
      expect(read.pathname).toBe('/gmail/v1/users/me/messages/m1')
      expect(Object.fromEntries(read.searchParams)).toEqual({ format: 'metadata', metadataHeaders: 'Message-ID' })
    })

    it('resolves to the Message-ID it was sent with when Gmail’s can’t be read, as the message has gone', async () => {
      fetch.mockResolvedValueOnce(respond(200, { id: 'm1', threadId: 't1', labelIds: ['SENT'] }))
      fetch.mockResolvedValueOnce(respond(500, { error: { message: 'Backend Error' } }))
      expect(await send(gmailAccount(), draft({ messageId: '<mine@gmail.com>' }))).toEqual({ messageId: '<mine@gmail.com>' })
    })

    it('fails with what Gmail says when it refuses the message', async () => {
      fetch.mockResolvedValueOnce(respond(400, { error: { code: 400, message: 'Invalid To header' } }))
      await expect(send(gmailAccount(), draft())).rejects.toThrow('Invalid To header')
      fetch.mockResolvedValueOnce(new Response('', { status: 503 }))
      await expect(send(gmailAccount(), draft())).rejects.toThrow('Gmail refused the message (503).')
    })

    it('fails as the network does when Gmail can’t be reached, so the message waits', async () => {
      const offline = Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('getaddrinfo ENOTFOUND gmail.googleapis.com'), { code: 'ENOTFOUND' }) })
      fetch.mockRejectedValueOnce(offline)
      await expect(send(gmailAccount(), draft())).rejects.toBe(offline)
    })
  })

  it('sends Microsoft mail through Graph with a Mail.Send token, the Bcc line kept for Graph to read', async () => {
    const a = account({ kind: 'microsoft', email: 'me@company.com', smtp: { host: 'smtp.office365.com', port: 587 } })
    await send(a, draft({ bcc: 'dan@example.com' }))
    expect(accessToken).toHaveBeenCalledWith(a, 'https://graph.microsoft.com/Mail.Send')
    const [token, raw] = sendMime.mock.calls[0]
    expect(token).toBe('access-token')
    expect((await simpleParser(raw)).bcc.value).toEqual([{ name: '', address: 'dan@example.com' }])
    expect(createTransport).not.toHaveBeenCalled()
    expect(saveToSent).not.toHaveBeenCalled()
  })

  it('sends from a shared Microsoft mailbox through Graph, with that mailbox in From', async () => {
    const a = account({ kind: 'microsoft', email: 'me@company.com', smtp: { host: 'smtp.office365.com', port: 587 } })
    updateSettings({ identities: { [a.id]: [{ name: 'Sales', email: 'sales@company.com' }] } })
    await send(a, draft({ from: 'sales@company.com' }))
    expect((await simpleParser(sendMime.mock.calls[0][1])).from.value).toEqual([{ name: 'Sales', address: 'sales@company.com' }])
  })

  it('sends from a shared mailbox account through Graph as that mailbox, with a Mail.Send.Shared token', async () => {
    const parent = account({ kind: 'microsoft', email: 'me@company.com', smtp: { host: 'smtp.office365.com', port: 587 } })
    const shared = account({ kind: 'microsoft', via: parent.id, name: 'Info', email: 'info@company.com', smtp: { host: 'smtp.office365.com', port: 587 } })
    await send(shared, draft())
    expect(accessToken).toHaveBeenCalledWith(shared, 'https://graph.microsoft.com/Mail.Send.Shared')
    const [, raw, from] = sendMime.mock.calls[0]
    expect(from).toBe('info@company.com')
    expect((await simpleParser(raw)).from.value).toEqual([{ name: 'Info', address: 'info@company.com' }])
    expect(createTransport).not.toHaveBeenCalled()
  })

  it('sends on a shared mailbox’s behalf where Exchange refuses Send As, from the member’s own mailbox, and says so once', async () => {
    const parent = account({ kind: 'microsoft', email: 'me@company.com', smtp: { host: 'smtp.office365.com', port: 587 } })
    const shared = account({ kind: 'microsoft', via: parent.id, name: 'Info', email: 'info@company.com', smtp: { host: 'smtp.office365.com', port: 587 } })
    sendMime.mockRejectedValueOnce(Object.assign(new Error('No Send As.'), { code: 'ErrorSendAsDenied' }))
    await send(shared, draft())
    // As Send As first, then from the member's own mailbox with the shared address as From, which Exchange sends on its behalf.
    expect(sendMime.mock.calls.map(([, , from]) => from)).toEqual(['info@company.com', undefined])
    // From another mailbox, Microsoft asks for Mail.Send.Shared, on its behalf as much as as it.
    expect(accessToken.mock.calls.map(([, scope]) => scope)).not.toContain('https://graph.microsoft.com/Mail.Send')
    expect(accessToken).toHaveBeenLastCalledWith(expect.objectContaining({ id: shared.id }), 'https://graph.microsoft.com/Mail.Send.Shared')
    expect((await simpleParser(sendMime.mock.calls[1][1])).from.value).toEqual([{ name: 'Info', address: 'info@company.com' }])
    const since = listAccounts().find((a) => a.id === shared.id)
    expect([since.sendsOnBehalf, since.sendRefused]).toEqual([expect.stringMatching(/^\d{4}-\d\d-\d\dT/), undefined])
    // The next goes the same way, and keeps since when.
    sendMime.mockRejectedValueOnce(Object.assign(new Error('No Send As.'), { code: 'ErrorSendAsDenied' }))
    await send(shared, draft())
    expect(listAccounts().find((a) => a.id === shared.id).sendsOnBehalf).toBe(since.sendsOnBehalf)
    // Once Send As is granted, it goes as the mailbox again.
    await send(shared, draft())
    expect(listAccounts().find((a) => a.id === shared.id).sendsOnBehalf).toBeUndefined()
  })

  it('remembers when Exchange refuses to send from a shared mailbox as it and on its behalf, and forgets it once a message goes', async () => {
    const parent = account({ kind: 'microsoft', email: 'me@company.com', smtp: { host: 'smtp.office365.com', port: 587 } })
    const shared = account({ kind: 'microsoft', via: parent.id, name: 'Info', email: 'info@company.com', smtp: { host: 'smtp.office365.com', port: 587 } })
    const denied = () => Object.assign(new Error('Denied.'), { code: 'ErrorSendAsDenied' })
    sendMime.mockRejectedValueOnce(denied()).mockRejectedValueOnce(denied())
    await expect(send(shared, draft())).rejects.toThrow('Your organisation hasn’t let you send from info@company.com, as it or on its behalf.')
    const refused = listAccounts().find((a) => a.id === shared.id).sendRefused
    expect(refused).toMatch(/^\d{4}-\d\d-\d\dT/)
    // Another failure says nothing of Send As, and leaves it as it was.
    sendMime.mockRejectedValueOnce(new Error('Microsoft refused the message (500).'))
    await expect(send(shared, draft())).rejects.toThrow('(500)')
    expect(listAccounts().find((a) => a.id === shared.id).sendRefused).toBe(refused)
    await send(shared, draft())
    expect(listAccounts().find((a) => a.id === shared.id).sendRefused).toBeUndefined()
  })

  it('sends to those the server takes, and says whom it refused', async () => {
    // As Nodemailer resolves when the server takes some of the recipients and refuses the rest.
    const refusal = Object.assign(new Error('Recipient command failed: 550 5.1.1 No such mailbox'), { code: 'EENVELOPE', response: '550 5.1.1 No such mailbox', responseCode: 550, recipient: 'bad@example.com' })
    transport.sendMail.mockResolvedValueOnce({ accepted: ['anna@example.com'], rejected: ['bad@example.com'], rejectedErrors: [refusal] })
    const { unsaved } = await send(account(), draft({ to: 'anna@example.com, bad@example.com' }))
    expect(unsaved).toMatchObject({ refused: ['bad@example.com'], message: '550 5.1.1 No such mailbox' })
    expect(saveToSent).toHaveBeenCalled()
  })

  it('fails when the server refuses the message', async () => {
    transport.sendMail.mockRejectedValueOnce(new Error('550 Mailbox unavailable'))
    await expect(send(account(), draft())).rejects.toThrow('550 Mailbox unavailable')
    expect(saveToSent).not.toHaveBeenCalled()
  })
})

describe('verify', () => {
  it('logs in to the SMTP server with the password given', async () => {
    const a = { ...account(), username: '' }
    await expect(verify(a, 'typed')).resolves.toBe(true)
    expect(createTransport.mock.calls[0][0].auth).toEqual({ user: 'me@example.com', pass: 'typed' })
    expect(transport.verify).toHaveBeenCalled()
    expect(transport.sendMail).not.toHaveBeenCalled()
  })

  it('fails when the login is refused', async () => {
    transport.verify.mockRejectedValueOnce(new Error('535 Authentication failed'))
    await expect(verify(account(), 'wrong')).rejects.toThrow('535 Authentication failed')
  })
})

describe('largest', () => {
  /** An SMTP server on this Mac whose EHLO says `extensions`, counting those who say it. */
  async function server(extensions) {
    const asked = { times: 0 }
    const listening = createServer((socket) => {
      socket.write('220 test ESMTP\r\n')
      socket.on('data', (data) => {
        for (const line of String(data).split('\r\n').filter(Boolean)) {
          if (/^EHLO/i.test(line)) (asked.times++, socket.write(['test', ...extensions].map((e, i, all) => `250${i < all.length - 1 ? '-' : ' '}${e}\r\n`).join('')))
          else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n')
          else socket.write('502 no\r\n')
        }
      })
    })
    await new Promise((resolve) => listening.listen(0, '127.0.0.1', resolve))
    return { port: listening.address().port, asked, close: () => listening.close() }
  }

  it('is what the SMTP server says with SIZE, asked once', async () => {
    const s = await server(['SIZE 10485760', 'AUTH PLAIN'])
    const a = account({ smtp: { host: '127.0.0.1', port: s.port } })
    await expect(largest(a)).resolves.toBe(10485760)
    await expect(largest(a)).resolves.toBe(10485760)
    expect(s.asked.times).toBe(1)
    s.close()
  })

  it('is null where the server names no size', async () => {
    const s = await server(['SIZE', 'AUTH PLAIN'])
    await expect(largest(account({ smtp: { host: '127.0.0.1', port: s.port } }))).resolves.toBeNull()
    s.close()
  })

  it('is null where the server can’t be reached', async () => {
    const s = await server([])
    s.close()
    await expect(largest(account({ smtp: { host: '127.0.0.1', port: s.port } }))).resolves.toBeNull()
  })

  it('is what Google and Microsoft take without asking', async () => {
    await expect(largest(account({ kind: 'google' }))).resolves.toBe(PROVIDER_LARGEST)
    await expect(largest(account({ kind: 'microsoft' }))).resolves.toBe(PROVIDER_LARGEST)
  })
})
