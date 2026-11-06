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
import { keepApart, keepCopy } from '../contacts/copies.ts'
import { t } from '../words.ts'
import { perAccount } from '../accounts/peraccount.ts'
import type { App } from '../api/people.js'
import type { Context } from './shared.ts'

/** Routes for people: contacts, pictures, the person panel, groups, blocking, address books and directories. */
export function peopleRoutes(app: App, { broadcast }: Context) {
  // Recipient suggestions, most-written-to first. Accounts whose inbox is fully in the copy suggest from all their mail
  // there; the others from their newest 500 messages, fetched over IMAP.
  app.get('/api/contacts', async (req, res) => {
    const accounts = listAccounts()
    const own = new Set(accounts.map((account) => account.email))
    const copied = accounts.filter((account) => cache.folder(account.id, 'INBOX')?.complete)
    const people = new Map()
    const fetched = await perAccount('contacts', accounts.filter((account) => !copied.includes(account)), async (account) => ({ people: await mail.contacts(account) }))
    for (const result of [...(copied.length ? [{ people: await suggestionsOf(copied) }] : []), ...fetched]) {
      for (const person of result.people ?? []) {
        if (own.has(person.address)) continue
        const known = people.get(person.address)
        people.set(person.address, known ? { ...known, name: known.name || person.name, weight: known.weight + person.weight } : person)
      }
    }
    res.json([...people.values()].sort((a, b) => b.weight - a.weight))
  })

  // The picture for `address`: Google's (the UI is redirected to it) or Microsoft's (needs the account's token, so it is
  // served from here). Without one the UI shows initials.
  app.get('/api/picture', async (req, res) => {
    const picture = await pictures.pictureOf(String(req.query.address ?? ''))
    // A miss is cached too, so a list of people with no pictures doesn't ask again for each.
    if (!picture) return res.status(404).set('cache-control', 'private, max-age=600').end()
    res.set('cache-control', 'private, max-age=3600')
    if ('url' in picture) res.redirect(picture.url)
    else res.type(picture.type).send(picture.data)
  })

  // Who someone is and how they relate to you, for the person panel (person.ts).
  app.get('/api/people/zones', (req, res) => res.json(whereabouts(String(req.query.people ?? '').split(',').filter((address) => address.includes('@')))))

  app.get('/api/person', async (req, res) => {
    const address = String(req.query.address ?? '')
    if (!address.includes('@')) return res.status(400).json({ error: t('That is no address.') })
    res.json(await personOf(address))
  })

  // Blocking sends someone's mail to Spam in every account through the filter all blocked senders share (block.ts). Both
  // routes answer at once; the filters are updated in the background (contacts/writing.ts), which notifies every window
  // like saving and groups do.
  app.post('/api/block', (req, res) => res.json(block(String(req.body.address ?? ''))))

  app.post('/api/unblock', (req, res) => res.json(unblock(String(req.body.address ?? ''))))

  // Everyone you have mail with plus saved contacts, for the People view (person.ts).
  app.get('/api/people', async (req, res) => res.json(await contactsOf()))

  // Marks that their message needs no answer (no-answer.ts).
  app.post('/api/no-answer', (req, res) => {
    const { accountId, messageId, value } = req.body
    getAccount(accountId)
    if (typeof messageId !== 'string' || !messageId) return res.status(400).json({ error: t('This message is gone; it may have been moved.') })
    mark(accountId, messageId, value !== false)
    res.json({})
  })

  // Contact groups (Google labels, CardDAV groups) for writing to everyone at once (groups.ts).
  app.get('/api/groups', async (req, res) => res.json(await contactGroups()))

  // Addresses the mail server expands to many (Microsoft groups, distribution lists, directory groups) and their members
  // where a directory lists them (groups.ts).
  app.get('/api/group-addresses', async (req, res) => res.json(await groupAddresses()))
  // Creating a contact group and changing its members (groups.ts).
  app.post('/api/groups', (req, res) => res.json({ id: newGroup(req.body.place, req.body.name) }))
  app.post('/api/groups/members', (req, res) => (changeGroup(req.body.place, req.body.id, { add: req.body.add, remove: req.body.remove }), res.json({ changed: true })))
  app.patch('/api/groups', (req, res) => (changeLabel(req.body.place, req.body.id, req.body.name), res.json({ changed: true })))
  app.delete('/api/groups', (req, res) => (changeLabel(req.body.place, req.body.id, null), res.json({ changed: true })))
  app.get('/api/group-members', async (req, res) => res.json({ members: await groupMembers(req.query.address) }))

  // Save to contacts: adds someone to a Google or Microsoft account's contacts or a CardDAV address book (save-contact.ts).
  app.post('/api/contacts/save', async (req, res) => {
    const { accountId, bookId, address, name, organization } = req.body
    await saveContact(bookId ? { book: String(bookId) } : getAccount(String(accountId)), { address, name, organization })
    res.json({ saved: true })
  })

  // Edit contact and Add to contact…: changes a saved contact's name, organisation, title, addresses and details where it is stored.
  app.patch('/api/contacts', async (req, res) => {
    const { address, name, organization, title, addresses, labels, details } = req.body
    await editContact(address, { name, organization, title, addresses, labels, details })
    res.json({ changed: true })
  })

  // Merges duplicate contacts (probably the same person) into one per account or address book, kept in sync with each
  // other; Undo cancels it for a few seconds. Duplicates can also be marked as different people (merge.ts).
  app.get('/api/contacts/duplicates', async (req, res) => res.json(await duplicates()))
  app.post('/api/contacts/duplicates/apart', (req, res) => (differentPeople(String(req.body.id ?? '')), res.json({})))
  app.post('/api/contacts/merge', async (req, res) => res.json(await mergeContacts(String(req.body.keep ?? ''), [req.body.merge].flat().map(String))))
  app.post('/api/contacts/unlink', async (req, res) => (await stopSyncing(String(req.body.address ?? '')), res.json({})))
  app.post('/api/contacts/copy', async (req, res) => (await keepCopy(req.body.address, String(req.body.accountId ?? '')), res.json({})))
  app.post('/api/contacts/keep-apart', (req, res) => (keepApart(req.body.address, [req.body.accountIds].flat().map(String)), res.json({})))
  app.post('/api/contacts/merge/undo', (req, res) => (undoMerge(String(req.body.id ?? '')), res.json({ undone: true })))

  // Address books (CardDAV, LDAP) beside the accounts' contacts: add, re-read, remove (addressbooks.ts). Their contents
  // appear in People, the person panel and suggestions like the accounts' contacts.
  app.get('/api/address-books', (req, res) => res.json(addressBooks.list()))

  // The contacts that come with Google and Microsoft accounts, as listed in the same settings sheet: counts, errors, or
  // that the account hasn't allowed them; plus re-reading an account's.
  app.get('/api/account-contacts', async (req, res) => res.json(await pictures.accountContacts()))

  // Each of these notifies every window to reload address books, People and the person panel; a re-read may have changed
  // a linked contact copy, which is synced to the others now (links.ts).
  const changed = () => (broadcast({ type: 'address-books' }), void syncLinks().catch(() => {}))

  app.post('/api/account-contacts/:id/refresh', async (req, res) => (res.json(await pictures.readContactsAgain(getAccount(req.params.id))), changed()))

  app.post('/api/address-books', async (req, res) => {
    const { kind, url, username, password, base, account } = req.body
    res.json(await addressBooks.add({ kind, url, username, password, base, account }))
    changed()
  })

  app.post('/api/address-books/:id/refresh', async (req, res) => (res.json(await addressBooks.refresh(req.params.id)), changed()))

  // An IMAP account's own address book isn't read automatically again once removed.
  app.delete('/api/address-books/:id', (req, res) => {
    const owner = addressBooks.list().find((book) => book.id === req.params.id)?.account
    addressBooks.remove(req.params.id)
    if (owner && listAccounts().some((account) => account.id === owner)) saveAccount({ ...getAccount(owner), contacts: null })
    res.json({})
    changed()
  })

  // People in the LDAP directories whose name or address contains every typed word, for suggestions and People's filter.
  app.get('/api/directory', async (req, res) => {
    const text = String(req.query.q ?? '').trim()
    res.json(text.length < 2 ? [] : await addressBooks.search(text))
  })
}
