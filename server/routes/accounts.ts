import { getAccount, listAccounts, saveAccountWithSecret, updateAccount } from '../accounts/accounts.ts'
import { discover, loginError } from '../accounts/discover.ts'
import * as identities from '../accounts/identities.ts'
import * as log from '../log.ts'
import * as mail from '../mail/mail.ts'
import * as mailbox from '../mail/mailbox.ts'
import { PERMISSIONS, permissions, signInStatus, startSignIn } from '../accounts/oauth.ts'
import { addShared, onAccountsChanged } from '../accounts/shared.ts'
import * as smtp from '../mail/send.ts'
import * as sync from '../mail/sync.ts'
import { misfit, servers, shown } from './shared.ts'

export type MailAccount = import('../mail/imap.ts').MailAccount

/**
 * Accounts: adding, changing and removing them, discovering servers, signing in to Google and Microsoft.
 */
export function accountsRoutes(app: import('../api/accounts.js').App, { broadcast, forgetAccount, listening, openExternal, synced, watchAll }: import('./shared.ts').Context) {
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
    const account = { ...fields, kind: 'password' as const, email: fields.email.trim().toLowerCase() } as MailAccount & import('../api/accounts.js').NewAccount
    // What refused it is said in words, and whether the server settings are what to check.
    const check = (which: 'imap' | 'smtp', verify: (account: MailAccount, password: string) => Promise<unknown>) => verify(account, password).catch((error) => {
      log.warn('accounts: could not sign in', { ...servers(account), which, error })
      throw loginError(error, account, which)
    })
    try {
      await check('imap', mail.verify)
      await check('smtp', smtp.verify)
    } catch (error) {
      const refused = (error as Error & { servers?: boolean })
      return res.status(400).json({ error: refused.message, servers: refused.servers })
    }
    const saved = saveAccountWithSecret(account, password)
    await mail.forget(saved.id)
    await sync.stop(saved.id)
    mailbox.forget(saved.id)
    synced.delete(saved.id)
    log.info('accounts: added', servers(saved))
    res.json(shown(saved))
  })

  // Its label, color and the name recipients see; the rest changes only by adding the address again.
  app.patch('/api/accounts/:id', (req, res) => {
    const account = updateAccount(req.params.id, req.body)
    log.info('accounts: changed', { account: account.id })
    res.json(shown(account))
  })

  // A shared mailbox's account changes by itself when sending from it is refused, or works again: the UI asks again.
  onAccountsChanged(() => broadcast({ type: 'accounts' }))

  // A Microsoft shared mailbox, added through this account as an account of its own; see shared.ts.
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
    const { state, url } = startSignIn(req.body.provider, req.body.email, listening() as number, req.body.ask)
    openExternal?.(url)
    res.json({ state, url })
  })

  app.get('/api/oauth/:state', (req, res) => {
    const { status, error, accountId } = signInStatus(req.params.state)
    res.json({ status, error, accountId })
  })
}
