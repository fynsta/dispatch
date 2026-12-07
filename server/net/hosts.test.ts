import { describe, expect, it } from 'vitest'
import { hostOf, inOrganisationOf, organisationOf, shownHost, typedWebAddresses } from './hosts.ts'

describe('organisationOf', () => {
  it('takes a subdomain as its organisation', () => {
    expect(organisationOf('bo@eu.firma.de')).toBe('firma.de')
    expect(organisationOf('firma.de')).toBe('firma.de')
    expect(organisationOf('mail.firma.co.uk')).toBe('firma.co.uk')
    expect(organisationOf('prof@geo.uni-nord.ch')).toBe('uni-nord.ch')
    expect(organisationOf('anna@mail.sap.de')).toBe('sap.de')
    expect(organisationOf('anna@gmail.com')).toBe('')
  })
})

describe('inOrganisationOf', () => {
  it('takes in your own addresses and your organisation’s, not your mail provider’s', () => {
    const inOwn = inOrganisationOf(['Mila@Firma.de', 'mila@gmail.com'])
    expect(['mila@firma.de', 'bo@eu.firma.de', 'mila@gmail.com'].map(inOwn)).toEqual([true, true, true])
    expect(['anna@gmail.com', 'anna@other.de'].map(inOwn)).toEqual([false, false])
  })
})

describe('typedWebAddresses', () => {
  it('reads a typed calendar or feed address alike', () => {
    expect(typedWebAddresses('example.com/cal.ics')).toEqual(['https://example.com/cal.ics', 'http://example.com/cal.ics'])
    expect(typedWebAddresses('webcal://example.com/cal.ics')).toEqual(['https://example.com/cal.ics'])
    expect(typedWebAddresses('feed:https://example.com/rss')).toEqual(['https://example.com/rss'])
    expect(typedWebAddresses('feed://example.com/rss')).toEqual(['https://example.com/rss'])
    expect(typedWebAddresses('http://intranet/cal.ics')).toEqual(['http://intranet/cal.ics'])
    expect(typedWebAddresses('localhost:4517')).toEqual(['https://localhost:4517/', 'http://localhost:4517/'])
    for (const nothing of ['hello', 'ftp://example.com/x', 'webcal://', '']) expect(typedWebAddresses(nothing)).toBeNull()
  })
})

describe('hostOf', () => {
  it('tells servers apart by their port and www', () => {
    expect(hostOf('https://dav.example.com:8443/cards/')).toBe('dav.example.com:8443')
    expect(hostOf('https://www.example.com/feed')).not.toBe(hostOf('https://example.com/feed'))
  })

  it('gives back what does not parse', () => expect(hostOf('not a url')).toBe('not a url'))
})

describe('shownHost', () => {
  it('names the host without www or a port', () => expect(shownHost('https://www.example.com:8443/feed')).toBe('example.com'))

  it('gives back what does not parse', () => expect(shownHost('not a url')).toBe('not a url'))
})
