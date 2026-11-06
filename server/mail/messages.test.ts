import { describe, expect, it } from 'vitest'
import { aboutMeeting, summaries } from './messages.ts'

const part = (type: string, rest = {}) => ({ type, ...rest })

describe('mail about a meeting', () => {
  it('is mail with a calendar part, as Google’s and Outlook’s invitations and answers carry', () => {
    const google = part('multipart/mixed', {
      childNodes: [part('multipart/alternative', { childNodes: [part('text/plain'), part('text/html'), part('text/calendar', { parameters: { method: 'REQUEST' } })] }), part('application/ics', { parameters: { name: 'invite.ics' } })],
    })
    expect(aboutMeeting({ bodyStructure: google })).toBe(true)
    expect(aboutMeeting({ bodyStructure: part('multipart/alternative', { childNodes: [part('text/plain'), part('text/calendar')] }) })).toBe(true)
  })

  it('is mail with an .ics file, whatever type it is sent as', () => {
    const attached = part('multipart/mixed', { childNodes: [part('text/plain'), part('application/octet-stream', { disposition: 'attachment', dispositionParameters: { filename: 'Offsite.ICS' } })] })
    expect(aboutMeeting({ bodyStructure: attached })).toBe(true)
  })

  it('is mail Exchange marks as a meeting’s, which may carry no calendar', () => {
    const headers = Buffer.from('Content-Type: text/html\r\nContent-Class: urn:content-classes:calendarmessage\r\n')
    expect(aboutMeeting({ headers, bodyStructure: part('text/html') })).toBe(true)
  })

  it('is no other mail', () => {
    const pdf = part('multipart/mixed', { childNodes: [part('text/plain'), part('application/pdf', { dispositionParameters: { filename: 'agenda.pdf' } })] })
    expect(aboutMeeting({ bodyStructure: pdf, headers: Buffer.from('Content-Class: urn:content-classes:message\r\n') })).toBe(false)
    expect(aboutMeeting({})).toBe(false)
  })
})

describe('a message as the list shows it', () => {
  it('names the files it holds, from its structure', async () => {
    const account = { id: 'a', email: 'me@example.com' } as Parameters<typeof summaries>[0]
    const bodyStructure = part('multipart/mixed', {
      childNodes: [part('text/plain'), part('application/pdf', { disposition: 'attachment', dispositionParameters: { filename: 'agenda.pdf' }, encoding: 'base64', size: 4000 })],
    })
    const [withFile, without] = await summaries(account, 'INBOX', [
      { uid: 1, envelope: { subject: 'Agenda' }, bodyStructure },
      { uid: 2, envelope: { subject: 'Plain' }, bodyStructure: part('text/plain') },
    ] as Parameters<typeof summaries>[2])
    expect(withFile.files).toEqual([{ name: 'agenda.pdf', size: 3000, type: 'application/pdf' }])
    expect(without.files).toBeUndefined()
  })
})
