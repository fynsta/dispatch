import { getAccount } from '../accounts/accounts.ts'
import { pgpInfo, pgpIdentity, removePgp, removeSmime, savePgp, saveSmime, setPgpSigning, setSmimeSigning, smimeInfo } from '../trust/own-keys.ts'
import { encryptionTo, lookUpKeys } from '../trust/keys.ts'
import * as log from '../log.ts'
import { listedUrls, reputation } from '../trust/reputation.ts'
import { refusal } from '../refusal.ts'
import * as pgp from '../trust/pgp.ts'
import * as keychain from '../trust/keychain.ts'
import { keychainIdentities, keychainIdentity, readIdentity } from '../trust/smime.ts'
import { t } from '../text/words.ts'
import { routes } from '../api/trust.ts'
import { serving } from './serving.ts'
import type { Express } from 'express'

export function trustRoutes(server: Express) {
  const app = serving(server, routes)
  app.get('/api/accounts/:id/smime', (req, res) => res.json(smimeInfo(getAccount(req.params.id).id)))
  app.post('/api/accounts/:id/smime', async (req, res) => {
    const account = getAccount(req.params.id)
    const identity = req.body.keychain ? await keychainIdentity(req.body.keychain) : readIdentity(Buffer.from(req.body.file ?? '', 'base64'), req.body.password ?? '')
    if (!identity.addresses.length) throw refusal(400, t('This certificate isn’t for an email address, so it can’t sign mail.'))
    log.info('smime: added', { account: account.id, expires: identity.expires })
    res.json(saveSmime(account.id, identity))
  })
  app.get('/api/keychain/identities', async (req, res) => {
    if (!keychain.available()) return res.json({ here: false, identities: [] })
    res.json({ here: true, identities: await keychainIdentities() })
  })
  app.patch('/api/accounts/:id/smime', (req, res) => res.json(setSmimeSigning(getAccount(req.params.id).id, req.body.sign)))
  app.get('/api/accounts/:id/pgp', (req, res) => res.json(pgpInfo(getAccount(req.params.id).id)))
  app.post('/api/accounts/:id/pgp', async (req, res) => {
    const account = getAccount(req.params.id)
    const key = req.body.generate ? await pgp.generate({ name: account.name, address: account.email }) : await pgp.readIdentity(req.body.key ?? '', req.body.passphrase)
    if (!key.addresses.length) throw refusal(400, t('This key isn’t for an email address, so it can’t sign mail.'))
    log.info('pgp: added', { account: account.id, generated: req.body.generate ?? false })
    res.json(savePgp(account.id, key))
  })
  app.patch('/api/accounts/:id/pgp', (req, res) => res.json(setPgpSigning(getAccount(req.params.id).id, req.body.sign)))
  app.get('/api/accounts/:id/pgp/public', (req, res) => res.json({ key: pgpIdentity(getAccount(req.params.id).id)?.publicKey ?? null }))
  app.delete('/api/accounts/:id/pgp', (req, res) => {
    removePgp(getAccount(req.params.id).id)
    log.info('pgp: removed', { account: req.params.id })
    res.json({})
  })

  app.get('/api/encryption', async (req, res) => {
    const account = getAccount(req.query.account)
    const own = { smime: Boolean(smimeInfo(account.id)), pgp: Boolean(pgpInfo(account.id)) }
    const { method, missing, problem } = await encryptionTo((req.query.addresses ?? '').split(',').filter(Boolean), own)
    res.json({ method, missing, problem })
  })

  app.post('/api/keys/lookup', async (req, res) => res.json({ found: await lookUpKeys(req.body.addresses) }))
  app.delete('/api/accounts/:id/smime', (req, res) => {
    removeSmime(getAccount(req.params.id).id)
    log.info('smime: removed', { account: req.params.id })
    res.json({})
  })
  app.get('/api/link-safety', (req, res) => res.json(reputation().state()))
  app.post('/api/link-safety/refresh', async (req, res) => res.json(await reputation().refresh()))
  app.post('/api/link-safety/check', (req, res) => {
    const { url } = req.body
    res.json(url.length <= 16_384 ?listedUrls([url]) : [])
  })
}
