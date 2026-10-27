import { getAccount, listAccounts, saveAccount, setSecret, updateAccount } from '../accounts/accounts.js'
import { discover, loginError } from '../accounts/discover.js'
import * as identities from '../accounts/identities.js'
import * as log from '../log.js'
import * as mail from '../mail/mail.js'
import * as mailbox from '../mail/mailbox.js'
import { PERMISSIONS, permissions, signInStatus, startSignIn } from '../accounts/oauth.js'
import { addShared, onAccountsChanged } from '../accounts/shared.js'
import * as smtp from '../mail/send.js'
import * as sync from '../mail/sync.js'
import { misfit, servers, shown } from './shared.js'

/**
 * Accounts: adding, changing and removing them, discovering servers, signing in to Google and Microsoft.
 * @param {import('../api/accounts.js').App} app
 * @param {import('./shared.js').Context} context
 */
export function accountsRoutes(app, { broadcast, forgetAccount, listening, openExternal, synced, watchAll }) {
  // The UI asks for the accounts after every change to them, which is when a new one starts being watched.
  app.get('/api/accounts', (req, res) => {
    watchAll()
    res.json(listAccounts().map(shown))
  })

  // The names and addresses each account can send from, by account ID; see identities.js.
  app.get('/api/identities', async (req, res) => {
    const accounts = listAccounts()
    res.json(Object.fromEntries(await Promise.all(accounts.map(async (account) => [account.id, await identities.identities(account)]))))
  })

  app.post('/api/discover', async (req, res) => {
    if (typeof req.body.email !== 'string') throw misfit()
    res.json(await discover(req.body.email))
  })

  app.post('/api/accounts', async (req, res) => {
    if (typeof req.body.email !== 'string') throw misfit()
    // An address added again is the account it was; an ID of the request's would make it another's.
    const { password, id: _, ...fields } = req.body
    const account = { ...fields, kind: 'password', email: fields.email.trim().toLowerCase() }
    // What refused it is said in words, and whether the server settings are what to check.
    const check = (which, verify) => verify(account, password).catch((error) => {
      log.warn('accounts: could not sign in', { ...servers(account), which, error })
      throw loginError(error, account, which)
    })
    try {
      await check('imap', mail.verify)
      await check('smtp', smtp.verify)
    } catch (error) {
      return res.status(400).json({ error: error.message, servers: error.servers })
    }
    const saved = saveAccount(account)
    setSecret(saved.id, password)
    await mail.forget(saved.id)
    await sync.stop(saved.id)
    mailbox.forget(saved.id)
    synced.delete(saved.id)
    log.info('accounts: added', servers(saved))
    res.json(saved)
  })

  // Its label, color and the name recipients see; the rest changes only by adding the address again.
  app.patch('/api/accounts/:id', (req, res) => {
    const account = updateAccount(req.params.id, req.body)
    log.info('accounts: changed', { account: account.id })
    res.json(shown(account))
  })

  // A shared mailbox's account changes by itself when sending from it is refused, or works again: the UI asks again.
  onAccountsChanged(() => broadcast({ type: 'accounts' }))

  // A Microsoft shared mailbox, added through this account as an account of its own; see shared.js.
  app.post('/api/accounts/:id/shared', async (req, res) => {
    const saved = await addShared(req.params.id, req.body.email, req.body.name)
    await mail.forget(saved.id)
    await sync.stop(saved.id)
    synced.delete(saved.id)
    res.json(shown(saved))
  })

  // What Google or Microsoft allows the account besides its mail.
  app.get('/api/accounts/:id/permissions', async (req, res) => res.json(await permissions(getAccount(req.params.id))))

  // The account's S/MIME certificate, which signs its mail and opens mail encrypted to it: added from a .p12 file and
  // its password, signing new mail or not by default, and removed.
  app.get('/api/accounts/:id/largest', async (req, res) => res.json({ largest: await smtp.largest(getAccount(req.params.id)) }))
  // Answers once the account is out of the settings, and tells every window; its sync stops and its mail goes behind.
  app.delete('/api/accounts/:id', (req, res) => {
    getAccount(req.params.id)
    forgetAccount(req.params.id).catch((error) => log.warn('accounts: could not drop all of an account removed', { account: req.params.id, error }))
    broadcast({ type: 'accounts' })
    res.json({})
  })

  // `ask`: the IDs of permissions an account lacks, to sign in again for; see oauth.js.
  app.post('/api/oauth', (req, res) => {
    if (!Object.hasOwn(PERMISSIONS, req.body.provider)) throw misfit()
    const { state, url } = startSignIn(req.body.provider, req.body.email, listening(), req.body.ask)
    openExternal(url)
    res.json({ state, url })
  })

  app.get('/api/oauth/:state', (req, res) => {
    const { status, error, accountId } = signInStatus(req.params.state)
    res.json({ status, error, accountId })
  })
}
