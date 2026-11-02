import { getAccount, listAccounts, saveAccount } from '../accounts/accounts.ts'
import * as cache from '../mail/cache.ts'
import * as addressBooks from '../contacts/addressbooks.ts'
import { block, unblock } from '../mail/block.ts'
import * as mail from '../mail/mail.ts'
import { contactsOf, personOf, suggestionsOf } from '../contacts/person.ts'
import { whereabouts } from '../contacts/zones.ts'
import { mark } from '../contacts/no-answer.ts'
import { changeGroup, changeLabel, contactGroups, groupAddresses, groupMembers, newGroup } from '../contacts/groups.ts'
import * as pictures from '../contacts/pictures.ts'
import { editContact, saveContact } from '../contacts/save-contact.ts'
import { differentPeople, duplicates, mergeContacts, stopSyncing, undoMerge } from '../contacts/merge.ts'
import { syncLinks } from '../contacts/links.ts'
import { t } from '../words.ts'
import { perAccount } from '../accounts/peraccount.ts'

/**
 * People: contacts, pictures, the person panel, groups, blocking, address books and directories.
 */
export function peopleRoutes(app: import('../api/people.js').App, { broadcast }: import('./shared.ts').Context) {
  // People to suggest as recipients, the most written to first.
  // Accounts whose inbox is all in the copy suggest from all their mail there; the rest from their newest 500 messages, over IMAP.
  app.get('/api/contacts', async (req, res) => {
    const accounts = listAccounts()
    const own = new Set(accounts.map((a) => a.email))
    const copied = accounts.filter((a) => cache.folder(a.id, 'INBOX')?.complete)
    const people = new Map()
    const fetched = await perAccount('contacts', accounts.filter((a) => !copied.includes(a)), async (account) => ({ people: await mail.contacts(account) }))
    for (const result of [...(copied.length ? [{ people: await suggestionsOf(copied) }] : []), ...fetched]) {
      for (const person of result.people ?? []) {
        if (own.has(person.address)) continue
        const known = people.get(person.address)
        people.set(person.address, known ? { ...known, name: known.name || person.name, weight: known.weight + person.weight } : person)
      }
    }
    res.json([...people.values()].sort((a, b) => b.weight - a.weight))
  })

  // The picture of whoever has `address`: Google's, which the UI is sent on to, or Microsoft's, which needs the account's token
  // and so comes from here. Without one the UI keeps the initials.
  app.get('/api/picture', async (req, res) => {
    const picture = await pictures.pictureOf(String(req.query.address ?? ''))
    // Not finding one is kept for a while too, so that a list of people the server knows none of doesn't ask for each again.
    if (!picture) return res.status(404).set('cache-control', 'private, max-age=600').end()
    res.set('cache-control', 'private, max-age=3600')
    if ('url' in picture) res.redirect(picture.url)
    else res.type(picture.type).send(picture.data)
  })

  // Who someone is and what you have to do with each other, for the person panel; see person.js.
  app.get('/api/people/zones', (req, res) => res.json(whereabouts(String(req.query.people ?? '').split(',').filter((a) => a.includes('@')))))

  app.get('/api/person', async (req, res) => {
    const address = String(req.query.address ?? '')
    if (!address.includes('@')) return res.status(400).json({ error: t('That is no address.') })
    res.json(await personOf(address))
  })

  // Blocking someone sends their mail to Spam in every account, by the filter blocked senders share; see block.ts. Both
  // answer at once, and the filters change behind (contacts/writing.js), which tells every window, as saving and groups do.
  app.post('/api/block', (req, res) => res.json(block(String(req.body.address ?? ''))))

  app.post('/api/unblock', (req, res) => res.json(unblock(String(req.body.address ?? ''))))

  // Everyone you have mail with, and your saved contacts, for Contacts; see person.js.
  app.get('/api/people', async (req, res) => res.json(await contactsOf()))

  // Their message needs no answer: see no-answer.js.
  app.post('/api/no-answer', (req, res) => {
    const { accountId, messageId, value } = req.body
    getAccount(accountId)
    if (typeof messageId !== 'string' || !messageId) return res.status(400).json({ error: t('This message is gone; it may have been moved.') })
    mark(accountId, messageId, value !== false)
    res.json({})
  })

  // The groups kept among the contacts, Google's labels and CardDAV books' groups, to write to all at once; see groups.js.
  app.get('/api/groups', async (req, res) => res.json(await contactGroups()))

  // Addresses the mail server sends on to many, Microsoft's groups and distribution lists and directories' groups, and
  // who is in one where a directory says; see groups.js.
  app.get('/api/group-addresses', async (req, res) => res.json(await groupAddresses()))
  // A new contact group, and who is in one changed; see groups.js.
  app.post('/api/groups', (req, res) => res.json({ id: newGroup(req.body.place, req.body.name) }))
  app.post('/api/groups/members', (req, res) => (changeGroup(req.body.place, req.body.id, { add: req.body.add, remove: req.body.remove }), res.json({ changed: true })))
  app.patch('/api/groups', (req, res) => (changeLabel(req.body.place, req.body.id, req.body.name), res.json({ changed: true })))
  app.delete('/api/groups', (req, res) => (changeLabel(req.body.place, req.body.id, null), res.json({ changed: true })))
  app.get('/api/group-members', async (req, res) => res.json({ members: await groupMembers(req.query.address) }))

  // Save to contacts: adds someone to a Google or Microsoft account's contacts, or to a CardDAV address book; see save-contact.js.
  app.post('/api/contacts/save', async (req, res) => {
    const { accountId, bookId, address, name, organization } = req.body
    await saveContact(bookId ? { book: String(bookId) } : getAccount(String(accountId)), { address, name, organization })
    res.json({ saved: true })
  })

  // Edit contact, and Same person as…: a saved contact's name, organisation, title, addresses and details changed where it is kept.
  app.patch('/api/contacts', async (req, res) => {
    const { address, name, organization, title, addresses, details } = req.body
    await editContact(address, { name, organization, title, addresses, details })
    res.json({ changed: true })
  })

  // Merge duplicate contacts: the saved contacts that are probably one person, merged into one in each account or address
  // book and kept in sync between them, which Undo calls off for a few seconds; or said to be different people. See merge.ts.
  app.get('/api/contacts/duplicates', async (req, res) => res.json(await duplicates()))
  app.post('/api/contacts/duplicates/apart', (req, res) => (differentPeople(String(req.body.id ?? '')), res.json({})))
  app.post('/api/contacts/merge', async (req, res) => res.json(await mergeContacts(String(req.body.keep ?? ''), [req.body.merge].flat().map(String))))
  app.post('/api/contacts/unlink', async (req, res) => (await stopSyncing(String(req.body.address ?? '')), res.json({})))
  app.post('/api/contacts/merge/undo', (req, res) => (undoMerge(String(req.body.id ?? '')), res.json({ undone: true })))

  // Address books beside the accounts' contacts, CardDAV and LDAP, to add, read again and remove; see addressbooks.js.
  // What they hold shows through People, the person panel and the suggestions, as the accounts' contacts do.
  app.get('/api/address-books', (req, res) => res.json(addressBooks.list()))

  // The contacts that come with Google and Microsoft accounts, as the same sheet lists them: how many, or what went wrong,
  // or that the account hasn't allowed them; and reading an account's again.
  app.get('/api/account-contacts', async (req, res) => res.json(await pictures.accountContacts()))

  // Each of these tells every window, which reads the address books, People and the person panel again; what was read
  // anew may have changed a linked copy, which the others are given now (links.ts).
  const changed = () => (broadcast({ type: 'address-books' }), void syncLinks().catch(() => {}))

  app.post('/api/account-contacts/:id/refresh', async (req, res) => (res.json(await pictures.readContactsAgain(getAccount(req.params.id))), changed()))

  app.post('/api/address-books', async (req, res) => {
    const { kind, url, username, password, base, account } = req.body
    res.json(await addressBooks.add({ kind, url, username, password, base, account }))
    changed()
  })

  app.post('/api/address-books/:id/refresh', async (req, res) => (res.json(await addressBooks.refresh(req.params.id)), changed()))

  // An IMAP account's own, once removed, isn't read again on its own.
  app.delete('/api/address-books/:id', (req, res) => {
    const owner = addressBooks.list().find((b) => b.id === req.params.id)?.account
    addressBooks.remove(req.params.id)
    if (owner && listAccounts().some((a) => a.id === owner)) saveAccount({ ...getAccount(owner), contacts: null })
    res.json({})
    changed()
  })

  // The people in the LDAP directories whose name or address has every word typed, for suggestions and People's filter.
  app.get('/api/directory', async (req, res) => {
    const text = String(req.query.q ?? '').trim()
    res.json(text.length < 2 ? [] : await addressBooks.search(text))
  })
}
