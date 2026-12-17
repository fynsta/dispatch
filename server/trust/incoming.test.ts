import { simpleParser } from 'mailparser'
import { describe, expect, it } from 'vitest'
import { Incoming } from './incoming.ts'

const plain = { kind: 'password', email: 'me@plain.invalid', imap: { host: 'imap.plain.invalid' } }
const deliveredTo = (parsed, own) => new Incoming(parsed, plain, own).deliveredTo()

const mail = (head: string) => simpleParser(`${head}\r\nFrom: list@lists.example\r\nSubject: Hi\r\n\r\nHello`)

describe('Incoming.deliveredTo', () => {
  it('gives the address a message reached when it is not among its recipients', async () => {
    expect(deliveredTo(await mail('Delivered-To: mila@home.example\r\nTo: team@lists.example'), [])).toEqual({ address: 'mila@home.example' })
  })

  it('gives none when that address is a recipient', async () => {
    expect(deliveredTo(await mail('Delivered-To: mila@home.example\r\nTo: Mila <Mila@home.example>'), [])).toBeUndefined()
  })

  it('prefers the first of the user’s addresses it reached on its way', async () => {
    const parsed = await mail('Delivered-To: mila@home.example\r\nDelivered-To: mila.old@work.example\r\nDelivered-To: team@lists.example\r\nTo: team@lists.example')
    expect(deliveredTo(parsed, ['mila@home.example', 'mila.old@work.example'])).toEqual({ address: 'mila.old@work.example' })
  })

  it('gives none for a message without the header', async () => {
    expect(deliveredTo(await mail('To: team@lists.example'), [])).toBeUndefined()
  })
})
