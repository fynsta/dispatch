import { describe, expect, it } from 'vitest'
import { readCards, readGroups, withContact, withMember, withName, writeCard, writeGroup } from './vcard.ts'
import { noDetails } from './details.ts'

const crlf = (lines) => lines.join('\r\n') + '\r\n'

describe('reading vCards from other apps', () => {
  it('finds the preferred address wherever its TYPE is', () => {
    const [card] = readCards(crlf(['BEGIN:VCARD', 'VERSION:3.0', 'FN:A', 'EMAIL;TYPE=HOME:a@x.example', 'EMAIL;TYPE=pref;TYPE=INTERNET:b@x.example', 'END:VCARD']))
    expect(card.addresses).toEqual(['b@x.example', 'a@x.example'])
    const [old] = readCards(crlf(['BEGIN:VCARD', 'VERSION:2.1', 'FN:A', 'EMAIL;HOME:a@x.example', 'EMAIL;INTERNET;PREF:b@x.example', 'END:VCARD']))
    expect(old.addresses).toEqual(['b@x.example', 'a@x.example'])
  })

  it('reads vCard 2.1’s quoted-printable values', () => {
    const [card] = readCards(
      crlf([
        'BEGIN:VCARD',
        'VERSION:2.1',
        'FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:J=C3=BCrgen =',
        'M=C3=BCller',
        'ORG;QUOTED-PRINTABLE;CHARSET=ISO-8859-1:Bl=E4ser',
        'EMAIL;INTERNET:j@x.example',
        'END:VCARD',
      ]),
    )
    expect(card.name).toBe('Jürgen Müller')
    expect(card.organization).toBe('Bläser')
  })
})

describe('reading vCards', () => {
  it('reads a vCard 3 as Apple writes it', () => {
    const [card] = readCards(
      crlf([
        'BEGIN:VCARD',
        'VERSION:3.0',
        'UID:abc',
        'N:Weber;Anna;;;',
        'FN:Anna Weber',
        'ORG:Acme GmbH;Product',
        'TITLE:Product Lead',
        'item1.EMAIL;type=INTERNET:anna@home.example',
        'item2.EMAIL;type=INTERNET;type=pref:Anna@Acme.de',
        'PHOTO;ENCODING=b;TYPE=JPEG:/9j/4AAQ',
        ' SkZJRg==',
        'REV:20261102T093000Z',
        'END:VCARD',
      ]),
    )
    expect(card).toEqual({
      uid: 'abc',
      name: 'Anna Weber',
      addresses: ['anna@acme.de', 'anna@home.example'],
      organization: 'Acme GmbH',
      department: 'Product',
      title: 'Product Lead',
      photo: { type: 'image/jpeg', data: Buffer.from('/9j/4AAQSkZJRg==', 'base64') },
      labels: {},
      details: noDetails(),
      updated: '2026-11-02T09:30:00.000Z',
    })
  })

  it('reads the label Apple gives an address in its group, not Apple’s own kinds', () => {
    const [card] = readCards(
      crlf([
        'BEGIN:VCARD',
        'VERSION:3.0',
        'FN:Prestige',
        'item1.EMAIL;type=INTERNET:Buchhaltung@prestige.de',
        'item1.X-ABLabel:Buchhaltung',
        'item2.EMAIL;type=INTERNET:info@prestige.de',
        'item2.X-ABLabel:_$!<Work>!$_',
        'item3.URL:https://prestige.de',
        'item3.X-ABLabel:Shop',
        'END:VCARD',
      ]),
    )
    expect(card.labels).toEqual({ 'buchhaltung@prestige.de': 'Buchhaltung' })
  })

  it('reads phone numbers, postal addresses, a birthday, websites and a note', () => {
    const [card] = readCards(
      crlf([
        'BEGIN:VCARD',
        'VERSION:3.0',
        'FN:Anna Weber',
        'EMAIL:anna@acme.de',
        'item1.TEL;type=CELL;type=VOICE;type=pref:+49 170 1234567',
        'TEL;TYPE=WORK,VOICE:+49 30 1234',
        'TEL;TYPE=FAX:+49 30 1235',
        'item2.ADR;type=HOME;type=pref:;Hinterhaus;Torstraße 1;Berlin;;10119;Germany',
        'item2.X-ABADR:de',
        'BDAY;X-APPLE-OMIT-YEAR=1604:1604-02-29',
        'URL:weber.example',
        'NOTE:Met at the fair\\, 2024\\nLikes tea',
        'END:VCARD',
      ]),
    )
    expect(card.details).toEqual({
      phones: [
        { kind: 'mobile', value: '+49 170 1234567' },
        { kind: 'work', value: '+49 30 1234' },
        { kind: 'other', value: '+49 30 1235' },
      ],
      places: [{ kind: 'home', street: 'Torstraße 1\nHinterhaus', city: 'Berlin', region: '', postalCode: '10119', country: 'Germany' }],
      birthday: '--02-29',
      websites: ['weber.example'],
      notes: 'Met at the fair, 2024\nLikes tea',
    })
    const [four] = readCards(crlf(['BEGIN:VCARD', 'VERSION:4.0', 'FN:B', 'EMAIL:b@example.com', 'BDAY:19900517', 'TEL;VALUE=uri;TYPE="home,voice":tel:+1-555-0100', 'END:VCARD']))
    expect(four.details).toMatchObject({ birthday: '1990-05-17', phones: [{ kind: 'home', value: '+1-555-0100' }] })
  })

  it('reads a vCard 4', () => {
    const [card] = readCards(crlf(['BEGIN:VCARD', 'VERSION:4.0', 'N:Müller;Jonas;;;', 'EMAIL;PREF=1:jonas@example.com', 'PHOTO:data:image/png;base64,iVBORw0K', 'END:VCARD']))
    expect(card).toMatchObject({ name: 'Jonas Müller', addresses: ['jonas@example.com'], photo: { type: 'image/png', data: Buffer.from('iVBORw0K', 'base64') } })
  })

  it('keeps a picture given by its address', () => {
    const [card] = readCards(crlf(['BEGIN:VCARD', 'VERSION:3.0', 'FN:Lee\\, Sam', 'ORG:Smith\\; Sons', 'EMAIL:sam@example.com', 'PHOTO;VALUE=uri:https://example.com/sam.jpg', 'END:VCARD']))
    expect(card).toMatchObject({ name: 'Lee, Sam', organization: 'Smith; Sons', photo: { url: 'https://example.com/sam.jpg' } })
  })

  it('names a card of a company by its organisation', () => {
    const [card] = readCards(crlf(['BEGIN:VCARD', 'VERSION:3.0', 'N:;;;;', 'ORG:Acme GmbH;', 'X-ABShowAs:COMPANY', 'EMAIL:info@acme.de', 'PHOTO;ENCODING=b;TYPE=JPG:AAEC', 'END:VCARD']))
    expect(card).toMatchObject({ name: 'Acme GmbH', organization: 'Acme GmbH', photo: { type: 'image/jpeg', data: Buffer.from([0, 1, 2]) } })
  })

  it('leaves out cards without an address but those with a birthday', () => {
    const cards = readCards(
      crlf([
        'BEGIN:VCARD', 'VERSION:3.0', 'FN:No Mail', 'TEL:123', 'END:VCARD',
        'BEGIN:VCARD', 'VERSION:3.0', 'FN:B', 'EMAIL:b@example.com', 'EMAIL:not an address', 'END:VCARD',
        'BEGIN:VCARD', 'VERSION:3.0', 'FN:Grandma', 'BDAY:1940-03-02', 'END:VCARD',
      ]),
    )
    expect(cards.map((c) => [c.name, c.addresses])).toEqual([['B', ['b@example.com']], ['Grandma', []]])
  })
})

describe('reading groups', () => {
  it('reads vCard 4’s groups and Apple’s, not cards that aren’t groups', () => {
    const text = crlf([
      'BEGIN:VCARD', 'VERSION:4.0', 'KIND:group', 'UID:g1', 'FN:Board', 'MEMBER:urn:uuid:anna', 'MEMBER:mailto:Ben@example.com', 'END:VCARD',
      'BEGIN:VCARD', 'VERSION:3.0', 'X-ADDRESSBOOKSERVER-KIND:group', 'UID:g2', 'N:Family;;;;', 'FN:Family', 'X-ADDRESSBOOKSERVER-MEMBER:urn:uuid:CARL', 'END:VCARD',
      'BEGIN:VCARD', 'VERSION:3.0', 'UID:anna', 'FN:Anna', 'EMAIL:anna@example.com', 'END:VCARD',
    ])
    expect(readGroups(text)).toEqual([
      { uid: 'g1', name: 'Board', members: [{ uid: 'anna' }, { address: 'ben@example.com' }] },
      { uid: 'g2', name: 'Family', members: [{ uid: 'CARL' }] },
    ])
    expect(readCards(text).map((c) => c.uid)).toEqual(['anna'])
  })
})

describe('writing a vCard', () => {
  it('writes the name, address and organisation, and reads back the same', () => {
    const text = writeCard({ uid: 'u1', name: 'Anna Maria Weber', address: 'anna@acme.de', organization: 'Acme; Co' })
    expect(text).toContain('N:Maria Weber;Anna;;;\r\n')
    expect(text).toContain('ORG:Acme\\; Co\r\n')
    expect(readCards(text)).toEqual([{ uid: 'u1', name: 'Anna Maria Weber', addresses: ['anna@acme.de'], labels: {}, organization: 'Acme; Co', department: null, title: null, photo: null, details: noDetails(), updated: null }])
  })

  it('names someone without a name by their address', () => {
    expect(readCards(writeCard({ address: 'x@example.com' }))[0].name).toBe('x@example.com')
  })

  it('gives a new card everything a contact has', () => {
    const details = { ...noDetails(), phones: [{ kind: 'mobile', value: '+49 170 1' }], notes: 'Tea' }
    const text = withContact(writeCard({ uid: 'u1', name: 'Nora Neu', address: 'nora@neu.example', organization: 'Neu AG' }), {
      name: 'Nora Neu',
      organization: 'Neu AG',
      title: 'Lead',
      addresses: ['nora@neu.example', 'nora@home.example'],
      labels: { 'nora@home.example': 'Privat' },
      details,
    })
    expect(readCards(text)).toEqual([
      { uid: 'u1', name: 'Nora Neu', addresses: ['nora@neu.example', 'nora@home.example'], labels: { 'nora@home.example': 'Privat' }, organization: 'Neu AG', department: null, title: 'Lead', photo: null, details, updated: null },
    ])
  })

  it('keeps a card without a name named by its address when it changes', () => {
    const changed = withContact(writeCard({ uid: 'u1', address: 'x@example.com' }), { name: '', title: 'Lead', addresses: ['x@example.com'] })
    expect(changed).toContain('FN:x@example.com\r\n')
  })
})

describe('changing a vCard', () => {
  const card = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    'UID:u1',
    'FN:A. Weber',
    'N:Weber;A.;;;',
    'item1.EMAIL;TYPE=INTERNET,pref:anna@acme.de',
    'EMAIL;TYPE=HOME:anna@old.de',
    'ORG:Acme;Design',
    'TEL:+49 30 1234',
    'END:VCARD',
    '',
  ].join('\r\n')

  it('gives a contact its name, organisation, title and addresses', () => {
    const changed = withContact(card, { name: 'Anna Weber', organization: 'Northwind', title: 'Lead', addresses: ['anna@weber.de', 'anna@acme.de'] })
    expect(readCards(changed)).toEqual([
      { uid: 'u1', name: 'Anna Weber', addresses: ['anna@acme.de', 'anna@weber.de'], labels: {}, organization: 'Northwind', department: 'Design', title: 'Lead', photo: null, details: { ...noDetails(), phones: [{ kind: 'other', value: '+49 30 1234' }] }, updated: null },
    ])
    expect(changed).toContain('N:Weber;Anna;;;\r\n')
    expect(changed).toContain('item1.EMAIL;TYPE=INTERNET,pref:anna@acme.de\r\n')
    expect(changed).toContain('TEL:+49 30 1234\r\n')
    expect(changed).not.toContain('anna@old.de')
  })

  it('labels addresses as Apple does', () => {
    const labelled = crlf(['BEGIN:VCARD', 'VERSION:3.0', 'FN:Prestige', 'item1.EMAIL;type=INTERNET:info@prestige.de', 'item1.X-ABLabel:Info', 'item2.EMAIL;type=INTERNET:shop@prestige.de', 'item2.X-ABLabel:_$!<Work>!$_', 'END:VCARD'])
    const changed = withContact(labelled, { name: 'Prestige', addresses: ['info@prestige.de', 'shop@prestige.de', 'buchhaltung@prestige.de'], labels: { 'buchhaltung@prestige.de': 'Buchhaltung', 'shop@prestige.de': 'Shop' } })
    expect(readCards(changed)[0].labels).toEqual({ 'shop@prestige.de': 'Shop', 'buchhaltung@prestige.de': 'Buchhaltung' })
    expect(changed).toContain('item3.EMAIL;TYPE=INTERNET:buchhaltung@prestige.de\r\nitem3.X-ABLabel:Buchhaltung\r\n')
    expect(changed).not.toContain('X-ABLabel:Info')
    expect(changed).not.toContain('_$!<Work>!$_')
    const unlabelled = withContact(labelled, { name: 'Prestige', addresses: ['info@prestige.de', 'shop@prestige.de'], labels: {} })
    expect(readCards(unlabelled)[0].labels).toEqual({})
    expect(unlabelled).toContain('item2.X-ABLabel:_$!<Work>!$_')
  })

  it('gives a contact its details, and reads back the same', () => {
    const details = {
      phones: [
        { kind: 'other', value: '+49 30 1234' },
        { kind: 'mobile', value: '+49 170 1' },
      ],
      places: [{ kind: 'work', street: 'Torstraße 1\nHof 2', city: 'Berlin', region: '', postalCode: '10119', country: 'Germany' }],
      birthday: '--05-17',
      websites: ['https://weber.example'],
      notes: 'Tea; no coffee',
    }
    const changed = withContact(card, { name: 'A. Weber', addresses: ['anna@acme.de'], details })
    expect(readCards(changed)[0].details).toEqual(details)
    expect(changed).toContain('TEL:+49 30 1234\r\n')
    expect(changed).toContain('TEL;TYPE=CELL:+49 170 1\r\n')
    expect(changed).toContain('ADR;TYPE=WORK:;Hof 2;Torstraße 1;Berlin;;10119;Germany\r\n')
    expect(changed).toContain('BDAY;X-APPLE-OMIT-YEAR=1604:1604-05-17\r\n')
    expect(withContact(card.replace('VERSION:3.0', 'VERSION:4.0'), { name: 'A. Weber', addresses: ['anna@acme.de'], details })).toContain('BDAY:--0517\r\n')
    expect(withContact(changed, { name: 'A. Weber', addresses: ['anna@acme.de'] })).toContain('TEL;TYPE=CELL:+49 170 1\r\n')
    expect(readCards(withContact(changed, { name: 'A. Weber', addresses: ['anna@acme.de'], details: noDetails() }))[0].details).toEqual(noDetails())
  })

  it('keeps the name’s parts while the name stays the same', () => {
    const doctor = card.replace('FN:A. Weber\r\nN:Weber;A.;;;', 'FN:Mary Jane Watson\r\nN:Watson;Mary Jane;;Dr.;').replace('ORG:Acme;Design\r\n', '')
    const changed = withContact(doctor, { name: 'Mary Jane Watson', title: 'Surgeon', addresses: ['anna@acme.de'] })
    expect(changed).toContain('FN:Mary Jane Watson\r\nN:Watson;Mary Jane;;Dr.;\r\n')
    expect(changed).toContain('TITLE:Surgeon\r\n')
    const chinese = card.replace('FN:A. Weber\r\nN:Weber;A.;;;', 'FN:Wang Xiaoming\r\nN:Wang;Xiaoming;;;')
    expect(withContact(chinese, { name: 'Wang Xiaoming', addresses: ['anna@acme.de'] })).toContain('N:Wang;Xiaoming;;;\r\n')
  })

  it('renames a group, and keeps who is in it', () => {
    const renamed = withName(withMember(writeGroup({ uid: 'g1', name: 'Book club' }), { add: 'urn:uuid:a' }), 'Readers')
    expect(readGroups(renamed)).toEqual([{ uid: 'g1', name: 'Readers', members: [{ uid: 'a' }] }])
  })
})

describe('writing groups', () => {
  it('makes a group as Apple’s Contacts does', () => {
    const made = writeGroup({ uid: 'g1', name: 'Book club' })
    expect(readGroups(made)).toEqual([{ uid: 'g1', name: 'Book club', members: [] }])
    const one = withMember(made, { add: 'urn:uuid:a' })
    expect(one).toMatch(/X-ADDRESSBOOKSERVER-MEMBER:urn:uuid:a\r\nEND:VCARD\r\n$/)
    expect(withMember(one, { add: 'URN:UUID:A' })).toBe(one)
    expect(readGroups(withMember(one, { remove: ['urn:uuid:a'] }))[0].members).toEqual([])
  })

  it('keeps vCard 4’s MEMBER for a vCard 4 group', () => {
    const card = ['BEGIN:VCARD', 'VERSION:4.0', 'UID:g2', 'FN:Press', 'KIND:group', 'NOTE:Long note that goes on', 'MEMBER:mailto:desk@paper.example', 'END:VCARD', ''].join('\r\n')
    const changed = withMember(card, { add: 'urn:uuid:b', remove: ['mailto:DESK@paper.example'] })
    expect(changed).toBe(['BEGIN:VCARD', 'VERSION:4.0', 'UID:g2', 'FN:Press', 'KIND:group', 'NOTE:Long note that goes on', 'MEMBER:urn:uuid:b', 'END:VCARD', ''].join('\r\n'))
  })
})
