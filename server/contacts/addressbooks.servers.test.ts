import { Client } from 'ldapts'
import { randomUUID } from 'node:crypto'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CARDDAV, LDAP, PASSWORD, serversReady, testAccount } from '../../test/mail-servers.ts'
import { addressBooks, saveAddressBooks } from './addressbooks.ts'
import * as books from './addressbooks.ts'
import { pictureOf, profileOf, savedContacts } from './pictures.ts'
import { changeGroup, contactGroups, newGroup } from './groups.ts'
import { saveContact } from './save-contact.ts'
import { current, onWrite, settled, waitingOf } from './writing.ts'
import { duplicates, mergeContacts } from './merge.ts'

beforeAll(() => serversReady())

const crlf = (lines) => lines.join('\r\n') + '\r\n'
const card = (uid, name, address, extra = []) => crlf(['BEGIN:VCARD', 'VERSION:3.0', `UID:${uid}`, `FN:${name}`, `EMAIL;TYPE=INTERNET:${address}`, ...extra, 'END:VCARD'])

// The test's own requests to Radicale, to make address books and put cards in them as another app would.
let user
const dav = (path, method, body, headers = {}) =>
  fetch(new URL(path, CARDDAV), { method, body, headers: { authorization: `Basic ${Buffer.from(`${user}:${PASSWORD}`).toString('base64')}`, ...headers } })
async function makeBook(name) {
  const path = `/${encodeURIComponent(user)}/${randomUUID()}/`
  const response = await dav(
    path,
    'MKCOL',
    `<?xml version="1.0"?><d:mkcol xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:carddav"><d:set><d:prop>
      <d:resourcetype><d:collection/><c:addressbook/></d:resourcetype><d:displayname>${name}</d:displayname>
    </d:prop></d:set></d:mkcol>`,
    { 'content-type': 'application/xml' },
  )
  expect(response.status).toBe(201)
  return path
}
const put = (path, uid, text) => dav(`${path}${uid}.vcf`, 'PUT', text, { 'content-type': 'text/vcard' })

// The directory's own admin, to put people in it.
async function directory(work) {
  const client = new Client({ url: LDAP.url })
  await client.bind(LDAP.admin, LDAP.password)
  try {
    return await work(client)
  } finally {
    await client.unbind()
  }
}
async function employee({ name, mail, title, department, photo }) {
  const [given, family] = name.split(' ')
  const uid = `u-${randomUUID().slice(0, 8)}`
  await directory((client) =>
    client.add(`uid=${uid},ou=people,${LDAP.base}`, {
      objectClass: ['inetOrgPerson'],
      uid,
      cn: name,
      givenName: given,
      sn: family,
      mail,
      ...(title && { title }),
      ...(department && { ou: department }),
      o: 'Example GmbH',
      ...(photo && { jpegPhoto: photo }),
    }),
  )
  return uid
}

beforeEach(() => {
  for (const book of addressBooks()) books.remove(book.id)
  user = `c-${randomUUID().slice(0, 8)}@test.local`
})

describe('CardDAV', () => {
  it('finds the address books at the server given, and counts their people as saved contacts, with their pictures', async () => {
    const path = await makeBook('Contacts')
    await put(path, 'a', card('a', 'Anna Weber', 'anna@acme.de', ['ORG:Acme GmbH;Product', 'TITLE:Lead', 'PHOTO;ENCODING=b;TYPE=JPEG:AAEC', 'EMAIL:a.weber@acme.de']))
    await put(path, 'b', card('b', 'Ben', 'ben@example.com'))
    const book = await books.add({ kind: 'carddav', url: CARDDAV, username: user, password: PASSWORD })
    expect(book).toMatchObject({ kind: 'carddav', name: user, url: new URL(`/${encodeURIComponent(user)}/`, CARDDAV).href, count: 3, writable: true })
    // The password is kept apart, sealed, never in the list.
    expect(JSON.stringify(addressBooks())).not.toContain(PASSWORD)

    const saved = await savedContacts()
    expect(saved.get('anna@acme.de')).toMatchObject({ name: 'Anna Weber', addresses: ['a.weber@acme.de'], organization: 'Acme GmbH', department: 'Product', title: 'Lead', saved: true })
    expect(saved.has('ben@example.com')).toBe(true)
    expect(await profileOf('a.weber@acme.de')).toMatchObject({ name: 'Anna Weber', addresses: ['anna@acme.de'] })
    expect(await pictureOf('anna@acme.de')).toEqual({ type: 'image/jpeg', data: Buffer.from([0, 1, 2]) })
  })

  it('finds the address books of a password account with its own sign-in, and they go with it', async () => {
    const account = testAccount()
    user = account.email
    await put(await makeBook('Family'), 'c', card('c', 'Cara', 'cara@example.com'))
    const book = await books.add({ kind: 'carddav', url: CARDDAV, account: account.id })
    expect(book).toMatchObject({ account: account.id, username: null, name: account.email, count: 1 })
    expect((await savedContacts()).has('cara@example.com')).toBe(true)
    books.removeFor(account.id)
    expect(books.list()).toEqual([])
    expect((await savedContacts()).has('cara@example.com')).toBe(false)
  })

  it('has the groups in its books, Apple’s and vCard 4’s, their members by UID or address', async () => {
    const path = await makeBook('Contacts')
    await put(path, 'a', card('a', 'Anna Weber', 'anna@acme.de'))
    await put(path, 'b', card('b', 'Ben', 'ben@example.com'))
    await put(path, 'n', crlf(['BEGIN:VCARD', 'VERSION:3.0', 'UID:n', 'FN:No Address', 'END:VCARD']))
    await put(path, 'g1', crlf(['BEGIN:VCARD', 'VERSION:3.0', 'UID:g1', 'FN:Board', 'N:Board;;;;', 'X-ADDRESSBOOKSERVER-KIND:group', 'X-ADDRESSBOOKSERVER-MEMBER:urn:uuid:a', 'X-ADDRESSBOOKSERVER-MEMBER:urn:uuid:n', 'X-ADDRESSBOOKSERVER-MEMBER:urn:uuid:b', 'END:VCARD']))
    await put(path, 'g2', crlf(['BEGIN:VCARD', 'VERSION:4.0', 'UID:g2', 'FN:Press', 'KIND:group', 'MEMBER:mailto:desk@paper.example', 'MEMBER:urn:uuid:a', 'END:VCARD']))
    await put(path, 'g3', crlf(['BEGIN:VCARD', 'VERSION:4.0', 'UID:g3', 'FN:Empty', 'KIND:group', 'MEMBER:urn:uuid:n', 'END:VCARD']))
    const book = await books.add({ kind: 'carddav', url: CARDDAV, username: user, password: PASSWORD })
    // The groups are no people: the count is the contacts' addresses.
    expect(book.count).toBe(2)
    expect(await contactGroups()).toEqual([
      { id: `${book.id} g1`, name: 'Board', where: user, place: { book: book.id }, members: [{ name: 'Anna Weber', address: 'anna@acme.de' }, { name: 'Ben', address: 'ben@example.com' }] },
      // One of no one with an address is kept, to put people in.
      { id: `${book.id} g3`, name: 'Empty', where: user, place: { book: book.id }, members: [] },
      { id: `${book.id} g2`, name: 'Press', where: user, place: { book: book.id }, members: [{ name: '', address: 'desk@paper.example' }, { name: 'Anna Weber', address: 'anna@acme.de' }] },
    ])
  })

  it('makes a group, puts people in it, saving one who isn’t a card yet, and takes one out, as other apps read it', async () => {
    const path = await makeBook('Contacts')
    await put(path, 'a', card('a', 'Anna Weber', 'anna@acme.de'))
    const book = await books.add({ kind: 'carddav', url: CARDDAV, username: user, password: PASSWORD })
    const place = { book: book.id }
    const id = await newGroup(place, 'Book club')
    await changeGroup(place, id, { add: { address: 'Anna@acme.de', name: 'Anna Weber' } })
    await changeGroup(place, id, { add: { address: 'mara@example.test', name: 'Mara Klein' } })
    // Twice is once.
    await changeGroup(place, id, { add: { address: 'mara@example.test', name: 'Mara Klein' } })
    expect((await contactGroups()).find((g) => g.id === id)).toMatchObject({ name: 'Book club', members: [{ name: 'Anna Weber', address: 'anna@acme.de' }, { name: 'Mara Klein', address: 'mara@example.test' }] })
    await changeGroup(place, id, { remove: 'anna@acme.de' })
    expect((await contactGroups()).find((g) => g.id === id).members).toEqual([{ name: 'Mara Klein', address: 'mara@example.test' }])
    // On the server, once the book has it: the group as Apple's Contacts keeps one, naming Mara's new card, and Anna's
    // card still there.
    await settled()
    const made = current(id)
    expect((await contactGroups()).find((g) => g.id === made).members).toEqual([{ name: 'Mara Klein', address: 'mara@example.test' }])
    const listing = await (await dav(path, 'PROPFIND', undefined, { depth: '1' })).text()
    expect(listing.match(/\.vcf/g)).toHaveLength(3)
    const groupCard = await (await dav(`${path}${made.split(' ')[1]}.vcf`, 'GET')).text()
    expect(groupCard).toMatch(/X-ADDRESSBOOKSERVER-KIND:group/)
    expect(groupCard.match(/X-ADDRESSBOOKSERVER-MEMBER:urn:uuid:/g)).toHaveLength(1)
    const notices = []
    onWrite({ notice: (text) => notices.push(text) })
    changeGroup(place, `${book.id} gone`, { remove: 'mara@example.test' })
    await settled()
    expect(notices).toEqual([expect.stringMatching(/That group is no longer there\.$/)])
  })

  it('says so when the server has no address books for the sign-in, and keeps nothing', async () => {
    await expect(books.add({ kind: 'carddav', url: CARDDAV, username: user, password: PASSWORD })).rejects.toThrow('has no address books for this sign-in')
    expect(books.list()).toEqual([])
  })

  it('saves someone to the address book as a new card, and they count as saved', async () => {
    const path = await makeBook('Contacts')
    const book = await books.add({ kind: 'carddav', url: CARDDAV, username: user, password: PASSWORD })
    await saveContact({ book: book.id }, { address: 'New@Example.com', name: 'Nora Neu', organization: 'Neu AG' })
    await settled()
    expect((await savedContacts()).get('new@example.com')).toMatchObject({ name: 'Nora Neu', organization: 'Neu AG' })
    // On the server, as any other app reads it.
    const listing = await (await dav(path, 'PROPFIND', undefined, { depth: '1' })).text()
    expect(listing.match(/\.vcf/g)).toHaveLength(1)
    await expect(saveContact({ book: book.id }, { address: 'new@example.com', name: 'Nora Neu' })).rejects.toThrow('among your contacts already')
  })

  it('merges copies in one book into one, handing it their groups and picture, and keeps another account’s copy in sync', async () => {
    const own = user
    const path = await makeBook('Contacts')
    await put(path, 'a1', card('a1', 'Anna Weber', 'anna@acme.de'))
    await put(path, 'a2', card('a2', 'Anna Weber', 'anna@home.example', ['TEL;TYPE=CELL:+49 170 2345678', 'PHOTO;ENCODING=b;TYPE=JPEG:AAEC']))
    await put(path, 'g', crlf(['BEGIN:VCARD', 'VERSION:3.0', 'UID:g', 'FN:Family', 'N:Family;;;;', 'X-ADDRESSBOOKSERVER-KIND:group', 'X-ADDRESSBOOKSERVER-MEMBER:urn:uuid:a2', 'END:VCARD']))
    const mine = await books.add({ kind: 'carddav', url: CARDDAV, username: user, password: PASSWORD })
    user = `c-${randomUUID().slice(0, 8)}@test.local`
    const theirs = await makeBook('Contacts')
    await put(theirs, 'b', card('b', 'Anna Weber', 'anna@acme.de', ['NOTE:Met at the fair']))
    const other = await books.add({ kind: 'carddav', url: CARDDAV, username: user, password: PASSWORD })

    const [group] = await duplicates()
    expect(group.records.map((r) => r.where).sort()).toEqual([own, own, user].sort())
    const id = (book, uid) => group.records.find((r) => r.place.book === book && r.place.contact.endsWith(`/${uid}.vcf`)).id
    await mergeContacts(id(mine.id, 'a1'), [id(mine.id, 'a2'), id(other.id, 'b')], 0)
    await vi.waitFor(() => expect(waitingOf('edit')).toEqual([]), { timeout: 10_000 })
    await settled()

    // In the first book, as any other app reads it: one card with everything, in the group, and the other gone.
    user = own
    const kept = await (await dav(`${path}a1.vcf`, 'GET')).text()
    expect(kept).toMatch(/EMAIL;TYPE=INTERNET:anna@home\.example/)
    expect(kept).toMatch(/TEL;TYPE=CELL:\+49 170 2345678/)
    expect(kept).toMatch(/NOTE:Met at the fair/)
    expect(kept).toMatch(/PHOTO;ENCODING=b;TYPE=JPEG:AAEC/)
    expect((await dav(`${path}a2.vcf`, 'GET')).status).toBe(404)
    expect(await (await dav(`${path}g.vcf`, 'GET')).text()).toMatch(/X-ADDRESSBOOKSERVER-MEMBER:urn:uuid:a1\r\n(?!.*urn:uuid:a2)/s)
    // The other account's is still there, with everything too, and they are no longer duplicates.
    user = other.name
    const synced = await (await dav(`${theirs}b.vcf`, 'GET')).text()
    expect(synced).toMatch(/anna@home\.example/)
    expect(synced).toMatch(/PHOTO;ENCODING=b;TYPE=JPEG:AAEC/)
    expect(await duplicates()).toEqual([])
  })

  it('asks the book only what changed since it was read, and has what another app added, changed and deleted', async () => {
    const path = await makeBook('Contacts')
    await put(path, 'a', card('a', 'Anna Weber', 'anna@acme.de'))
    await put(path, 'b', card('b', 'Ben', 'ben@example.com'))
    const book = await books.add({ kind: 'carddav', url: CARDDAV, username: user, password: PASSWORD })
    await put(path, 'c', card('c', 'Clara', 'clara@example.com'))
    await put(path, 'a', card('a', 'Anna Schmidt', 'anna@acme.de'))
    expect((await dav(`${path}b.vcf`, 'DELETE')).ok).toBe(true)
    const asked: string[] = []
    const real = globalThis.fetch
    vi.stubGlobal('fetch', (url, init) => (asked.push(`${init?.method ?? 'GET'} ${String(init?.body ?? '').match(/sync-collection|addressbook-multiget/)?.[0] ?? ''}`), real(url, init)))
    try {
      await books.refresh(book.id)
      const saved = await savedContacts()
      expect([...saved.keys()].sort()).toEqual(['anna@acme.de', 'clara@example.com'])
      expect(saved.get('anna@acme.de').name).toBe('Anna Schmidt')
      // A sync-collection, then the two cards it named, not the whole book.
      expect(asked.filter((a) => a.startsWith('REPORT'))).toEqual(['REPORT sync-collection', 'REPORT addressbook-multiget'])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('reads a book again, and says what went wrong when it can’t', async () => {
    const path = await makeBook('Contacts')
    const book = await books.add({ kind: 'carddav', url: CARDDAV, username: user, password: PASSWORD })
    await put(path, 'd', card('d', 'Dana', 'dana@example.com'))
    expect(await books.refresh(book.id)).toMatchObject({ count: 1 })
    // The server moved away meanwhile.
    saveAddressBooks(addressBooks().map((b) => ({ ...b, url: 'http://localhost:1/' })))
    expect(await books.refresh(book.id)).toMatchObject({ error: 'Could not reach localhost:1.' })
    // What it held when last read stands in meanwhile, as an account's contacts do.
    expect((await savedContacts()).has('dana@example.com')).toBe(true)
  })
})

describe('LDAP', () => {
  const add = (extra = {}) => books.add({ kind: 'ldap', url: LDAP.url, ...extra })

  it('reads the directory anonymously, under the base it names, and searches it by every word typed', async () => {
    const tag = randomUUID().slice(0, 6)
    await employee({ name: `Lena Kraus${tag}`, mail: `lena.${tag}@example.com`, title: 'Engineer', department: 'Platform' })
    await employee({ name: `Lars Kraus${tag}`, mail: `lars.${tag}@example.com` })
    const book = await add()
    expect(book).toMatchObject({ kind: 'ldap', name: new URL(LDAP.url.replace('ldap', 'http')).host, base: LDAP.base })
    expect(await books.search(`kraus${tag}`)).toHaveLength(2)
    expect(await books.search(`le kraus${tag}`)).toEqual([{ name: `Lena Kraus${tag}`, addresses: [`lena.${tag}@example.com`], organization: 'Example GmbH', department: 'Platform', title: 'Engineer' }])
    expect(await books.search(`lars.${tag}@`)).toHaveLength(1)
    expect(await books.search('*)(mail=*')).toEqual([])
  })

  it('says who someone is in the person panel, with the picture the directory keeps; they are not saved contacts', async () => {
    const tag = randomUUID().slice(0, 6)
    await employee({ name: 'Mia Roth', mail: `mia.${tag}@example.com`, title: 'Designer', department: 'Brand', photo: Buffer.from([0xff, 0xd8, 0xff]) })
    await add()
    expect(await profileOf(`mia.${tag}@example.com`)).toEqual({ name: 'Mia Roth', organization: 'Example GmbH', department: 'Brand', title: 'Designer' })
    expect(await pictureOf(`MIA.${tag}@example.com`)).toEqual({ type: 'image/jpeg', data: Buffer.from([0xff, 0xd8, 0xff]) })
    expect((await savedContacts()).has(`mia.${tag}@example.com`)).toBe(false)
    expect(await profileOf(`nobody.${tag}@example.com`)).toBeUndefined()
  })

  it('knows the directory’s groups with an address, how many are in each, and who is', async () => {
    const tag = randomUUID().slice(0, 6)
    const lena = await employee({ name: `Lena Group${tag}`, mail: `lena.g${tag}@example.com` })
    const lars = await employee({ name: `Lars Group${tag}`, mail: `lars.g${tag}@example.com` })
    await directory((client) =>
      client.add(`cn=team-${tag},ou=people,${LDAP.base}`, {
        objectClass: ['groupOfNames', 'extensibleObject'],
        cn: `team-${tag}`,
        displayName: `Team ${tag}`,
        mail: `team.${tag}@example.com`,
        member: [`uid=${lena},ou=people,${LDAP.base}`, `uid=${lars},ou=people,${LDAP.base}`],
      }),
    )
    await add()
    expect(await books.directoryGroups()).toContainEqual(expect.objectContaining({ name: `Team ${tag}`, address: `team.${tag}@example.com`, size: 2 }))
    expect(await books.directoryMembers(`team.${tag}@example.com`)).toEqual([
      { name: `Lena Group${tag}`, address: `lena.g${tag}@example.com` },
      { name: `Lars Group${tag}`, address: `lars.g${tag}@example.com` },
    ])
    expect(await books.directoryMembers(`nobody.${tag}@example.com`)).toBeNull()
  })

  it('signs in with a bind DN, and says so when the password is wrong', async () => {
    expect(await add({ username: LDAP.admin, password: LDAP.password, base: `ou=people,${LDAP.base}` })).toMatchObject({ username: LDAP.admin, base: `ou=people,${LDAP.base}` })
    await expect(add({ username: LDAP.admin, password: 'wrong' })).rejects.toThrow('did not accept that sign-in')
  })

  it('says so when nothing answers there', async () => {
    await expect(add({ url: 'ldap://localhost:1' })).rejects.toThrow('Could not reach localhost:1')
  })
})
