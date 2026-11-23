import { describe, expect, it } from 'vitest'
import { mailtoAddress, parseMailto } from './mailto.ts'

describe('mail links', () => {
  it('gives the address a calendar or contact names, as it is matched', () => {
    expect(['MAILTO:Anna@Example.com ', ' anna@example.com'].map(mailtoAddress)).toEqual(['anna@example.com', 'anna@example.com'])
  })

  it('reads the address alone', () => {
    expect(parseMailto('mailto:anna@example.com')).toEqual({ to: 'anna@example.com', cc: '', bcc: '', subject: '', body: '' })
  })

  it('reads the subject, body, cc and bcc, whatever their case', () => {
    expect(parseMailto('MAILTO:anna@example.com?Subject=Lunch%20on%20Friday%3F&CC=ben@example.com&bcc=me@example.com&body=Hi%2C%0D%0Aare%20you%20free%3F')).toEqual({
      to: 'anna@example.com',
      cc: 'ben@example.com',
      bcc: 'me@example.com',
      subject: 'Lunch on Friday?',
      body: 'Hi,\nare you free?',
    })
  })

  it('puts the addresses of the path and of to= together', () => {
    expect(parseMailto('mailto:anna@example.com,%22Ben%20O.%22%20%3Cben@example.com%3E?to=cleo@example.com&cc=a@x.org&cc=b@x.org').to).toBe(
      'anna@example.com,"Ben O." <ben@example.com>, cleo@example.com',
    )
    expect(parseMailto('mailto:?to=cleo@example.com&cc=a@x.org&cc=b@x.org')).toMatchObject({ to: 'cleo@example.com', cc: 'a@x.org, b@x.org' })
  })

  it('keeps a plus and a stray % as written', () => {
    expect(parseMailto('mailto:anna+news@example.com?subject=1+1=2&body=100%')).toMatchObject({ to: 'anna+news@example.com', subject: '1+1=2', body: '100%' })
  })

  it('leaves out what it does not fill in', () => {
    expect(parseMailto('mailto:anna@example.com?in-reply-to=%3Cx@y%3E&keywords=a')).toEqual({ to: 'anna@example.com', cc: '', bcc: '', subject: '', body: '' })
  })
})
