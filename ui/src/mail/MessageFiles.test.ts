import { describe, expect, it } from 'vitest'
import { shownAbove } from './MessageFiles'
import type { Message } from '../../../server/api/mail.js'

const file = (filename: string, contentType: string) => ({ index: 0, filename, contentType, size: 1 })
const message = (fields: Partial<Message>) => fields as Message

describe('a file a card above the message already shows', () => {
  it('is an attached invitation, when the message invites', () => {
    const invite = {} as Message['invite']
    expect(shownAbove(file('invite.ics', 'text/calendar'), message({ invite }))).toBe(true)
    expect(shownAbove(file('invite.ics', 'application/ics'), message({ invite }))).toBe(true)
    expect(shownAbove(file('invite.ics', 'text/calendar'), message({}))).toBe(false)
  })

  it('is a Wallet boarding pass, when the message books flights', () => {
    const pass = file('BoardingPass.pkpass', 'application/vnd.apple.pkpass')
    expect(shownAbove(pass, message({ flights: [{}] as Message['flights'] }))).toBe(true)
    expect(shownAbove(pass, message({ flights: [] }))).toBe(false)
  })

  it('is no other file', () => {
    expect(shownAbove(file('agenda.pdf', 'application/pdf'), message({ invite: {} as Message['invite'], flights: [{}] as Message['flights'] }))).toBe(false)
  })
})
