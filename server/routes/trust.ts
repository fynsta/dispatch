import { createHash } from 'node:crypto'
import { getAccount } from '../accounts/accounts.ts'
import { pgpInfo, pgpIdentity, removePgp, removeSmime, savePgp, saveSmime, setPgpSigning, setSmimeSigning, smimeInfo } from '../trust/own-keys.ts'
import { settings } from '../settings.ts'
import { encryptionTo, lookUpKeys } from '../trust/keys.ts'
import * as log from '../log.ts'
import { reputation } from '../trust/reputation.ts'
import * as pgp from '../trust/pgp.ts'
import * as keychain from '../trust/keychain.ts'
import { chainFrom, describe as describeCertificate, keychainProblem, readIdentity } from '../trust/smime.ts'
import { refusal } from '../refusal.ts'
import { t } from '../text/words.ts'
import type { App } from '../api/trust.js'

/** Routes for S/MIME and PGP (an account's certificate and key, Keychain identities, others' keys) and link safety. */
export function trustRoutes(app: App) {
  app.get('/api/accounts/:id/smime', (req, res) => res.json(smimeInfo(getAccount(req.params.id).id)))
  app.post('/api/accounts/:id/smime', async (req, res) => {
    const account = getAccount(req.params.id)
    const identity = req.body.keychain ? await keychainIdentity(String(req.body.keychain)) : readIdentity(Buffer.from(req.body.file ?? '', 'base64'), req.body.password ?? '')
    if (!identity.addresses.length) return res.status(400).json({ error: t('This certificate isn’t for an email address, so it can’t sign mail.') })
    log.info('smime: added', { account: account.id, expires: identity.expires })
    res.json(saveSmime(account.id, identity))
  })
  // The macOS Keychain identities that can sign and open mail; an account may use one instead of a .p12 file, so the
  // key stays in the Keychain. `here` says whether the Keychain is available at all.
  app.get('/api/keychain/identities', async (req, res) => {
    if (!keychain.available()) return res.json({ here: false, identities: [] })
    const found = await keychain.identities()
    res.json({
      here: true,
      identities: found.flatMap((der: Buffer) => (keychainProblem(der) ? [] : [{ id: createHash('sha256').update(der).digest('hex'), ...describeCertificate(der) }])),
    })
  })
  app.patch('/api/accounts/:id/smime', (req, res) => res.json(setSmimeSigning(getAccount(req.params.id).id, req.body.sign)))
  // The account's PGP key, which signs its mail and decrypts mail sent to it: generated here for its address or imported
  // with its passphrase; whether new mail is signed by default; its public key; removal.
  app.get('/api/accounts/:id/pgp', (req, res) => res.json(pgpInfo(getAccount(req.params.id).id)))
  app.post('/api/accounts/:id/pgp', async (req, res) => {
    const account = getAccount(req.params.id)
    const key = req.body.generate ? await pgp.generate({ name: account.name, address: account.email }) : await pgp.readIdentity(String(req.body.key ?? ''), req.body.passphrase)
    if (!key.addresses.length) return res.status(400).json({ error: t('This key isn’t for an email address, so it can’t sign mail.') })
    log.info('pgp: added', { account: account.id, generated: Boolean(req.body.generate) })
    res.json(savePgp(account.id, key))
  })
  app.patch('/api/accounts/:id/pgp', (req, res) => res.json(setPgpSigning(getAccount(req.params.id).id, req.body.sign)))
  app.get('/api/accounts/:id/pgp/public', (req, res) => res.json({ key: pgpIdentity(getAccount(req.params.id).id)?.publicKey ?? null }))
  app.delete('/api/accounts/:id/pgp', (req, res) => {
    removePgp(getAccount(req.params.id).id)
    log.info('pgp: removed', { account: req.params.id })
    res.json({})
  })

  // Whether mail from the account to `addresses` can be encrypted, which the composer shows before sending: the method,
  // the recipients it can't cover, and why.
  app.get('/api/encryption', async (req, res) => {
    const account = getAccount(String(req.query.account))
    const own = { smime: Boolean(smimeInfo(account.id)), pgp: Boolean(pgpInfo(account.id)) }
    const { method, missing, problem } = await encryptionTo(String(req.query.addresses ?? '').split(',').filter(Boolean), own)
    res.json({ method, missing, problem })
  })

  // Looks up PGP keys for `addresses` in their domains' Web Key Directories and at keys.openpgp.org, on user request.
  app.post('/api/keys/lookup', async (req, res) => res.json({ found: await lookUpKeys(req.body.addresses ?? []) }))
  app.delete('/api/accounts/:id/smime', (req, res) => {
    removeSmime(getAccount(req.params.id).id)
    log.info('smime: removed', { account: req.params.id })
    res.json({})
  })
  app.get('/api/link-safety', (req, res) => res.json(reputation().state()))
  app.post('/api/link-safety/refresh', async (req, res) => res.json(await reputation().refresh()))
  app.post('/api/link-safety/check', (req, res) => {
    const url = req.body.url
    res.json(settings().linkSafety === true && typeof url === 'string' && url.length <= 16_384 ? reputation().matchUrls([url]) : [])
  })
}

/** The Keychain identity whose certificate has SHA-256 `id`, with its certificate chain, in the form smime.ts takes. */
async function keychainIdentity(id: string) {
  const [found, others] = await Promise.all([keychain.identities(), keychain.certificates()])
  const leaf = found.find((der: Buffer) => createHash('sha256').update(der).digest('hex') === id)
  if (!leaf) throw refusal(404, t('That certificate isn’t in the Keychain any more.'))
  const problem = keychainProblem(leaf)
  if (problem) throw refusal(400, t('That certificate {problem}.', { problem }))
  return { certificates: [leaf, ...chainFrom(leaf, others)], key: null, ...describeCertificate(leaf) }
}
