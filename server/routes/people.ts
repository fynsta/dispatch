import { getAccount } from '../accounts/accounts.ts'
import * as addressBooks from '../contacts/addressbooks.ts'
import { block, unblock } from '../mail/block.ts'
import { contactsOf, personOf, suggestions } from '../contacts/person.ts'
import { whereabouts } from '../contacts/zones.ts'
import { mark } from '../contacts/no-answer.ts'
import { changeGroup, changeLabel, contactGroups, newGroup } from '../contacts/groups.ts'
import { groupAddresses, groupMembers } from '../contacts/groupAddresses.ts'
import { pictureOf } from '../contacts/pictures.ts'
import { accountContacts, readContactsAgain } from '../contacts/saved.ts'
import { editContact, importContacts, saveContact } from '../contacts/save-contact.ts'
import { deleteContact, undoDelete } from '../contacts/delete-contact.ts'
import { differentPeople, duplicates, mergeContacts, stopSyncing, undoMerge } from '../contacts/merge.ts'
import { syncLinks } from '../contacts/links.ts'
import { keepApart, keepCopy } from '../contacts/copies.ts'
import { t } from '../text/words.ts'
import { isAddress } from '../text/addresses.ts'
import { refusal } from '../refusal.ts'
import { inert, type Context } from './shared.ts'
import { routes } from '../api/people.ts'
import { serving } from './serving.ts'
import type { Express } from 'express'

const placeAsked = ({ accountId, bookId }: { accountId?: string; bookId?: string }) => (bookId ? { book: bookId } : getAccount(String(accountId)))

export function peopleRoutes(server: Express, { broadcast }: Context) {
  const app = serving(server, routes)
  app.get('/api/contacts', async (req, res) => res.json(await suggestions()))

  app.get('/api/picture', async (req, res) => {
    const picture = await pictureOf(req.query.address)
    if (!picture) return res.status(404).set('cache-control', 'private, max-age=600').end()
    inert(res).set('cache-control', 'private, max-age=3600').type(picture.type).send(picture.data)
  })

  app.get('/api/people/zones', (req, res) => res.json(whereabouts(req.query.people.split(',').filter(isAddress))))

  app.get('/api/person', async (req, res) => {
    const { address } = req.query
    if (!isAddress(address)) throw refusal(400, t('That is no address.'))
    res.json(await personOf(address))
  })

  app.post('/api/block', (req, res) => res.json(block(req.body.address)))

  app.post('/api/unblock', (req, res) => res.json(unblock(req.body.address)))

  app.get('/api/people', async (req, res) => res.json(await contactsOf({ senders: req.query.senders === '1' })))

  app.post('/api/no-answer', (req, res) => {
    const { accountId, messageId, value } = req.body
    getAccount(accountId)
    if (!messageId) throw refusal(400, t('This message is gone; it may have been moved.'))
    mark(accountId, messageId, value)
    res.json({})
  })

  app.get('/api/groups', async (req, res) => res.json(await contactGroups()))

  app.get('/api/group-addresses', async (req, res) => res.json(await groupAddresses()))
  app.post('/api/groups', (req, res) => res.json({ id: newGroup(req.body.place, req.body.name) }))
  app.post('/api/groups/members', (req, res) => (changeGroup(req.body.place, req.body.id, { add: req.body.add, remove: req.body.remove }), res.json({ changed: true })))
  app.patch('/api/groups', (req, res) => (changeLabel(req.body.place, req.body.id, req.body.name), res.json({ changed: true })))
  app.delete('/api/groups', (req, res) => (changeLabel(req.body.place, req.body.id, null), res.json({ changed: true })))
  app.get('/api/group-members', async (req, res) => res.json({ members: await groupMembers(req.query.address) }))

  app.post('/api/contacts/save', async (req, res) => {
    const { name, organization, title, addresses, labels, details } = req.body
    await saveContact(placeAsked(req.body), { name, organization, title, addresses, labels, details })
    res.json({ saved: true })
  })

  app.post('/api/contacts/import', async (req, res) => res.json(await importContacts(placeAsked(req.body), req.body.files)))

  app.patch('/api/contacts', async (req, res) => {
    const { address, name, organization, title, addresses, labels, details } = req.body
    await editContact(address, { name, organization, title, addresses, labels, details })
    res.json({ changed: true })
  })

  app.delete('/api/contacts', async (req, res) => res.json(await deleteContact(req.body.address)))
  app.post('/api/contacts/undelete', (req, res) => (undoDelete(req.body.id), res.json({})))

  app.get('/api/contacts/duplicates', async (req, res) => res.json(await duplicates()))
  app.post('/api/contacts/duplicates/apart', (req, res) => (differentPeople(req.body.id), res.json({})))
  app.post('/api/contacts/merge', async (req, res) => res.json(await mergeContacts(req.body.keep, req.body.merge)))
  app.post('/api/contacts/unlink', async (req, res) => (await stopSyncing(req.body.address), res.json({})))
  app.post('/api/contacts/copy', async (req, res) => (await keepCopy(req.body.address, req.body.accountId), res.json({})))
  app.post('/api/contacts/keep-apart', (req, res) => (keepApart(req.body.address, req.body.accountIds), res.json({})))
  app.post('/api/contacts/merge/undo', (req, res) => (undoMerge(req.body.id), res.json({ undone: true })))

  app.get('/api/address-books', (req, res) => res.json(addressBooks.list()))

  app.get('/api/account-contacts', async (req, res) => res.json(await accountContacts()))

  const changed = () => (broadcast({ type: 'address-books' }), void syncLinks().catch(() => {}))

  app.post('/api/account-contacts/:id/refresh', async (req, res) => (res.json(await readContactsAgain(getAccount(req.params.id))), changed()))

  app.post('/api/address-books', async (req, res) => {
    const { kind, url, username, password, base, account } = req.body
    res.json(await addressBooks.add({ kind, url, username, password, base, account }))
    changed()
  })

  app.post('/api/address-books/:id/refresh', async (req, res) => (res.json(await addressBooks.refresh(req.params.id)), changed()))

  app.delete('/api/address-books/:id', (req, res) => {
    addressBooks.takeOut(req.params.id)
    res.json({})
    changed()
  })

  app.get('/api/directory', async (req, res) => {
    const text = req.query.q.trim()
    res.json(text.length < 2 ? [] : await addressBooks.search(text))
  })
}
