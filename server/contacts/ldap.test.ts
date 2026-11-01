import { describe, expect, it } from 'vitest'
import { addressFilter, escapeFilter, personOf, searchFilter } from './ldap.ts'

describe('filters', () => {
  it('escapes what a filter would read as its own', () => {
    expect(escapeFilter('a*(b)\\c')).toBe('a\\2a\\28b\\29\\5cc')
  })

  it('finds people with an address by every word typed, in their name or at the start of their address', () => {
    expect(searchFilter(' anna  we* ')).toBe(
      '(&(mail=*)(|(cn=*anna*)(displayName=*anna*)(givenName=anna*)(sn=anna*)(mail=anna*))(|(cn=*we\\2a*)(displayName=*we\\2a*)(givenName=we\\2a*)(sn=we\\2a*)(mail=we\\2a*)))',
    )
  })

  it('finds someone by any of their addresses, also Active Directory’s', () => {
    expect(addressFilter('anna@acme.de')).toBe('(|(mail=anna@acme.de)(mailAlternateAddress=anna@acme.de)(proxyAddresses=smtp:anna@acme.de))')
  })
})

describe('entries', () => {
  it('reads OpenLDAP’s inetOrgPerson', () => {
    expect(personOf({ cn: 'Anna Weber', mail: ['Anna@Acme.de', 'a.weber@acme.de'], o: 'Acme GmbH', ou: 'Product', title: 'Lead' })).toEqual({
      name: 'Anna Weber',
      addresses: ['anna@acme.de', 'a.weber@acme.de'],
      organization: 'Acme GmbH',
      department: 'Product',
      title: 'Lead',
    })
  })

  it('reads Active Directory’s, its other addresses from proxyAddresses', () => {
    expect(
      personOf({ displayName: 'Jonas Müller', cn: 'jmueller', mail: 'jonas@acme.de', proxyAddresses: ['SMTP:jonas@acme.de', 'smtp:jm@acme.de', 'X500:/o=x'], company: 'Acme', department: 'Sales' }),
    ).toEqual({ name: 'Jonas Müller', addresses: ['jonas@acme.de', 'jm@acme.de'], organization: 'Acme', department: 'Sales', title: null })
  })
})
