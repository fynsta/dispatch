import { describe, expect, it } from 'vitest'
import { addressIn, displayName, domainOf, formatPerson, isAddress, isFreeMail, isRobot, messageIdFor, named, nameOf, organisationOf, takesNoReplies } from './addresses.ts'

describe('what an address is', () => {
  it('takes an address with or without a dot in its domain', () => {
    for (const address of ['anna@example.com', 'a.b+news@mail.example.co.uk', 'root@localhost', 'jonas@intranet']) expect(isAddress(address)).toBe(true)
  })

  it('refuses what is no address alone', () => {
    for (const text of ['', 'anna', '@example.com', 'anna@', 'anna@@example.com', 'an na@example.com', 'Anna <anna@example.com>', 'a@x.com, b@x.com', 'a@x.com;b@x.com', '"a"@x.com', `${'a'.repeat(250)}@x.com`, null, 42]) {
      expect(isAddress(text)).toBe(false)
    }
  })

  it('refuses a domain with an empty part', () => {
    for (const text of ['lena@test.local.', 'lena@.test.local', 'lena@test..local', 'lena@.']) expect(isAddress(text)).toBe(false)
  })

  it('finds the address in a recipient as typed', () => {
    expect(addressIn('Anna Weber <Anna@Example.com>')).toBe('anna@example.com')
    expect(addressIn('"Weber, Anna" <anna@example.com> ')).toBe('anna@example.com')
    expect(addressIn(' Jonas@Example.com ')).toBe('jonas@example.com')
  })
})

describe('what an address says', () => {
  it('takes the domain after the last @', () => {
    expect(domainOf('Anna@Mail.Example.com')).toBe('mail.example.com')
    expect(domainOf('"a@b"@example.com')).toBe('example.com')
    expect(domainOf('example.com')).toBe('example.com')
    expect(domainOf(undefined)).toBe('')
  })

  it('knows the addresses nobody reads', () => {
    expect(['noreply@github.com', 'no-reply@shop.example', 'donotreply@bank.example', 'do-not-reply@x.de', 'rubocop@noreply.github.com', 'billing+noreply@x.de'].every(takesNoReplies)).toBe(true)
    expect(['anna@example.com', 'noreplyanna@example.com', 'replies@example.com'].some(takesNoReplies)).toBe(false)
  })

  it('knows the addresses that send by themselves', () => {
    expect(['mailer-daemon@x.de', 'notifications@github.com', 'bounce@list.example', 'noreply@x.de'].every(isRobot)).toBe(true)
    expect(['anna@example.com', 'rubocop@noreply.github.com'].some(isRobot)).toBe(false)
  })

  it('knows the providers anyone has an address at', () => {
    expect(['gmail.com', 'GMX.de', 'proton.me', 'bluewin.ch'].every(isFreeMail)).toBe(true)
    expect(isFreeMail('northwind.test')).toBe(false)
  })

  it('takes a subdomain as its organisation', () => {
    expect(organisationOf('bo@eu.firma.de')).toBe('firma.de')
    expect(organisationOf('firma.de')).toBe('firma.de')
    expect(organisationOf('mail.firma.co.uk')).toBe('firma.co.uk')
    expect(organisationOf('anna@gmail.com')).toBe('')
  })

  it('makes a Message-ID at the address’s domain', () => {
    expect(messageIdFor('anna@Example.com', 'draft.7')).toBe('<draft.7@example.com>')
    expect(messageIdFor('anna@example.com')).toMatch(/^<[0-9a-f-]{36}@example\.com>$/)
  })
})

describe('the name a header gives someone', () => {
  it('cleans up a name Outlook has added to', () => {
    expect(nameOf("'Lara Maria Becker'")).toBe('Lara Maria Becker')
    expect(nameOf("An: 'Mila Krause'", 'mila@example.org')).toBe('Mila Krause')
    expect(nameOf("'tom@example.org'", 'tom@example.org')).toBe('')
    expect(nameOf('Tom@Example.org', 'tom@example.org')).toBe('')
    expect(nameOf('Re: Budget')).toBe('Re: Budget')
  })

  it('drops a name that is another address', () => {
    expect(nameOf('Northwind Air<feedback@info.northwind.test>', 'feedback@info.northwind.test')).toBe('Northwind Air')
    expect(nameOf('Tom Berger (tom@example.org)', 'tom@example.org')).toBe('Tom Berger')
    expect(nameOf('service@example.org', 'service=example.org@bounces.example.net')).toBe('')
    expect(nameOf('*|FNAME|*')).toBe('')
    expect(nameOf(", Ida Roth")).toBe('Ida Roth')
  })

  it('names the person a group or service relays, unquoted', () => {
    expect(nameOf("'Tom Berger' via Flutter Announcements")).toBe('Tom Berger via Flutter Announcements')
    expect(nameOf('Ida Roth (über Moodle)')).toBe('Ida Roth (über Moodle)')
  })

  it('puts the first name first', () => {
    expect(nameOf('Weber, Clara')).toBe('Clara Weber')
    expect(nameOf('Haas-Lindner, Ida')).toBe('Ida Haas-Lindner')
    expect(nameOf('Müller, Dr. Hans')).toBe('Dr. Hans Müller')
    expect(nameOf('Roth, Eva (Northwind Versicherung AG)')).toBe('Eva Roth (Northwind Versicherung AG)')
    expect(nameOf('Weber, Clara [Kanzlei Weber]')).toBe('Clara Weber [Kanzlei Weber]')
    expect(nameOf('Berger, Tom über Lerngruppe')).toBe('Tom Berger über Lerngruppe')
    expect(nameOf('Krause Mila, Frau')).toBe('Krause Mila, Frau')
    expect(nameOf('Rößler, Ida', 'i.roessler@example.org')).toBe('Ida Rößler')
    expect(nameOf('von der Lind, Tom', 'tvdlind@example.org')).toBe('Tom von der Lind')
    expect(nameOf('Lena, Northwind Ferries', 'df@e.northwind.test')).toBe('Lena, Northwind Ferries')
    expect(nameOf('Eva Roth, Northwind Languages', 'support@northwind.test')).toBe('Eva Roth, Northwind Languages')
    expect(nameOf('Acme, Inc.')).toBe('Acme, Inc.')
    expect(nameOf('King, Jr.')).toBe('King, Jr.')
    expect(nameOf('Anna, Ben, Carla')).toBe('Anna, Ben, Carla')
    expect(nameOf('Team 4, Sales')).toBe('Team 4, Sales')
  })

  it('leaves someone alone whose name needs nothing', () => {
    const anna = { name: 'Anna Schmidt', address: 'anna@example.org' }
    expect(named(anna)).toBe(anna)
    expect(named({ name: 'Schmidt, Anna', address: 'anna@example.org' })).toEqual(anna)
  })
})

describe('someone shown and written', () => {
  it('shows a person by name, else address', () => {
    expect(displayName({ name: 'Anna', address: 'anna@example.com' })).toBe('Anna')
    expect(displayName({ name: '', address: 'anna@example.com' })).toBe('anna@example.com')
    expect(displayName({})).toBe('')
  })

  it('writes a person as an address line', () => {
    expect(formatPerson({ name: 'Anna', address: 'anna@example.com' })).toBe('Anna <anna@example.com>')
    expect(formatPerson({ address: 'anna@example.com' })).toBe('anna@example.com')
    expect(formatPerson({})).toBe('')
  })

  it('quotes a name that has an @, a comma or a quote', () => {
    expect(formatPerson({ name: 'Support@ACME, Inc', address: 's@acme.com' })).toBe('"Support@ACME, Inc" <s@acme.com>')
    expect(formatPerson({ name: 'Anna "Ace" Schmidt', address: 'anna@example.com' })).toBe('"Anna \\"Ace\\" Schmidt" <anna@example.com>')
  })
})
