import { describe, expect, it } from 'vitest'
import { addressIn, answeringAs, ownAddressesOf, ownBy, displayName, domainOf, entriesEnd, entriesIn, firstNameOf, formatPerson, isAddress, isFreeMail, isRecipient, isRobot, lineWithout, mailtoAddress, messageIdFor, named, nameInAddress, nameOf, personIn, typedRecipients, workDomain } from './addresses.ts'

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

  it('gives the address a calendar or contact names, as it is matched', () => {
    expect(['MAILTO:Anna@Example.com ', ' anna@example.com'].map(mailtoAddress)).toEqual(['anna@example.com', 'anna@example.com'])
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
    const robots = ['noreply@github.com', 'no-reply@shop.example', 'donotreply@bank.example', 'do-not-reply@x.de', 'rubocop@noreply.github.com', 'billing+noreply@x.de', 'billing-noreply@shop.example']
    expect([...robots, 'mailer-daemon@x.de', 'postmaster@x.de', 'notifications@github.com', 'bounce@list.example', 'bounces+123@sendgrid.net'].every(isRobot)).toBe(true)
    expect(['anna@example.com', 'noreplyanna@example.com', 'replies@example.com'].some(isRobot)).toBe(false)
  })

  it('knows the providers anyone has an address at', () => {
    expect(['gmail.com', 'GMX.de', 'proton.me', 'bluewin.ch'].every(isFreeMail)).toBe(true)
    expect(isFreeMail('northwind.test')).toBe(false)
  })

  it('knows the work domain of an address', () => {
    expect([workDomain('anna@mail.firma.de'), workDomain('anna@gmail.com'), workDomain('Feed')]).toEqual(['mail.firma.de', null, null])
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
    expect(nameOf('Weber, Dipl.')).toBe('Weber, Dipl.')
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

describe('what to call someone', () => {
  it('is the first word of their name, else of their address', () => {
    expect(firstNameOf({ name: 'Anna Schmidt', address: 'anna@example.com' })).toBe('Anna')
    expect(firstNameOf({ address: 'anna.schmidt@example.com' })).toBe('Anna')
  })

  it('skips titles and takes the given name of “Surname, Given”', () => {
    expect(firstNameOf({ name: 'Weber, Jonas' })).toBe('Jonas')
    expect(firstNameOf({ name: 'Dr. Anna Müller' })).toBe('Anna')
    expect(firstNameOf({ name: 'Prof. Dr. Weber, Jonas' })).toBe('Jonas')
    expect(firstNameOf({ name: 'Acme, Inc.' })).toBe('Acme')
    expect(firstNameOf({ name: 'Dr.' })).toBe('Dr.')
    expect(firstNameOf({ name: 'Professor Ida Roth' })).toBe('Ida')
  })

  it('flips “Surname, Given” only where nameOf does', () => {
    const laura = { name: 'Laura, Direct Ferries', address: 'support@directferries.com' }
    expect(firstNameOf({ ...laura, name: nameOf(laura.name, laura.address) })).toBe('Laura')
    expect(firstNameOf({ name: 'Weber, Jonas', address: 'jonas.weber@acme.de' })).toBe('Jonas')
  })

  it('calls a role’s address by the address', () => {
    expect(firstNameOf({ address: 'info@acme.com' })).toBe('info@acme.com')
    expect(firstNameOf({ address: 'billing-noreply@shop.example' })).toBe('billing-noreply@shop.example')
  })
})

describe('your own addresses', () => {
  it('are every account’s and every identity’s', () => {
    expect(ownAddressesOf([{ email: 'Mila@test.local' }, { email: 'jo@test.local' }], { a1: [{ email: 'mila.k@test.local' }] })).toEqual(['mila@test.local', 'jo@test.local', 'mila.k@test.local'])
  })

  it('find the identity answering, written in any case', () => {
    const identities = [{ email: 'Mila@Test.local' }, { email: 'jo@test.local' }]
    expect(answeringAs([{ address: 'anna@example.com' }, { address: 'mila@test.LOCAL' }], identities)).toBe(identities[0])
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

  it('reads a person back as written', () => {
    for (const name of ['Anna "Ace" Schmidt', 'Example\\Anna', 'Support@ACME, Inc']) {
      const person = { name, address: 'anna@example.com' }
      expect(personIn(formatPerson(person))).toEqual(person)
    }
  })
})

describe('a To, Cc or Bcc line', () => {
  it('splits a line at its commas, but not in quotes', () => {
    expect(entriesIn('anna@example.com, Ben <ben@example.com>,  ')).toEqual(['anna@example.com', 'Ben <ben@example.com>'])
    expect(entriesIn('"Weber, Jonas" <jonas@example.com>, anna@example.com')).toEqual(['"Weber, Jonas" <jonas@example.com>', 'anna@example.com'])
    expect(entriesIn('Anna, ben@example.com')).toEqual(['Anna', 'ben@example.com'])
    expect(entriesIn('"A \\"B, C\\" D" <abcd@example.com>, ben@example.com')).toEqual(['"A \\"B, C\\" D" <abcd@example.com>', 'ben@example.com'])
    expect(entriesIn('')).toEqual([])
  })

  it('keeps a written person whose name has an @ or a comma whole', () => {
    const line = formatPerson({ name: 'Support@ACME, Inc', address: 's@acme.com' })
    expect(entriesIn(line)).toEqual([line])
  })

  it('splits after an <address> that more follows', () => {
    expect(entriesIn('Jonas <jonas@example.com> Anna <anna@example.com>')).toEqual(['Jonas <jonas@example.com>', 'Anna <anna@example.com>'])
    expect(entriesIn('"A > B" <ab@example.com> <c@example.com>, Dr (work) <d@example.com>')).toEqual(['"A > B" <ab@example.com>', '<c@example.com>', 'Dr (work) <d@example.com>'])
  })

  it('ends its complete entries at the last separator being typed', () => {
    expect(entriesEnd('anna@example.com, be')).toBe(17)
    expect(entriesEnd('anna@example.com\nben@example.com;')).toBe(33)
    expect(entriesEnd('anna@example.com, "Weber, Jo')).toBe(17)
    expect(entriesEnd('<a,b')).toBe(0)
  })

  it('splits at semicolons and line breaks too', () => {
    expect(entriesIn('anna@example.com; Ben <ben@example.com>;carla@example.com\ndora@example.com')).toEqual(['anna@example.com', 'Ben <ben@example.com>', 'carla@example.com', 'dora@example.com'])
    expect(entriesIn('"Weber; Jonas" <jonas@example.com>; anna@example.com')).toEqual(['"Weber; Jonas" <jonas@example.com>', 'anna@example.com'])
  })

  it('keeps a word without an address apart from the next address', () => {
    expect(entriesIn('zorro, Anna Becker <anna@example.com>')).toEqual(['zorro', 'Anna Becker <anna@example.com>'])
  })

  it('reads “Weber, Jonas <…>” as one person', () => {
    expect(typedRecipients('Weber, Jonas <jonas@example.com>, ben@example.com')).toEqual(['Jonas Weber <jonas@example.com>', 'ben@example.com'])
    expect(typedRecipients('"Weber; Jonas" <jonas@example.com>; Weber, Jonas <Jonas@Example.com>')).toEqual(['"Weber; Jonas" <jonas@example.com>', 'Jonas Weber <jonas@example.com>'])
    expect(typedRecipients('Anna, ben@example.com')).toEqual(['Anna', 'ben@example.com'])
  })

  it('takes an address alone or after a name', () => {
    expect(['anna@example.com', 'Anna <anna@example.com>', '"Weber, Jonas" <jonas@test>'].every(isRecipient)).toBe(true)
    expect(['Anna', 'anna@', '@example.com', 'Anna <>', 'anna @example.com'].some(isRecipient)).toBe(false)
  })

  it('takes an address out, keeping names', () => {
    expect(lineWithout('Anna <anna@firma.de>, ben@x.com', ['ben@x.com'])).toBe('Anna <anna@firma.de>')
  })
})

describe('whose an address is', () => {
  it('knows my own address whatever its case or spaces', () => {
    const isOwn = ownBy([' Me@Example.com'])
    expect(isOwn({ address: 'me@example.com ' })).toBe(true)
    expect(isOwn({ address: 'anna@example.com' })).toBe(false)
    expect(isOwn({})).toBe(false)
  })
})

describe('nameInAddress', () => {
  it('reads a first and last name', () => {
    expect(nameInAddress('anna.meier@uni.example')).toBe('Anna Meier')
    expect(nameInAddress('Anna-Lena_Meier+news@uni.example')).toBe('Anna-Lena Meier')
  })

  it('reads none where the address does not spell one', () => {
    for (const local of ['a.b', 'a.meier', 'anna', 'anna.meier2', 'support.team', 'no-reply.shop']) expect(nameInAddress(`${local}@uni.example`)).toBe('')
  })
})
