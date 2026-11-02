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

/** Routes for accounts: adding, changing and removing them, server discovery, and signing in to Google and Microsoft. */
export function accountsRoutes(app: import('../api/accounts.js').App, { broadcast, forgetAccount, listening, openExternal, synced, watchAll }: import('./shared.ts').Context) {
  const accountsChanged = () => broadcast({ type: 'accounts' })

  // The UI re-requests the accounts after every change; this is when a newly added account starts being watched.
  app.get('/api/accounts', (req, res) => {
    watchAll()
    res.json(listAccounts().map(shown))
  })

  // The names and addresses each account can send from, by account ID (identities.ts).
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
    // Adding an address again updates the same account; an ID from the request would create a different one.
    const { password, id: _, ...fields } = req.body
    const account = { ...fields, kind: 'password' as const, email: fields.email.trim().toLowerCase() } as MailAccount & import('../api/accounts.js').NewAccount
    // Turns a sign-in refusal into a readable error, flagging whether the server settings should be checked.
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
    accountsChanged()
    res.json(shown(saved))
  })

  // Changes the label, color and the name recipients see; everything else changes only by adding the address again.
  app.patch('/api/accounts/:id', (req, res) => {
    const account = updateAccount(req.params.id, req.body)
    log.info('accounts: changed', { account: account.id })
    accountsChanged()
    res.json(shown(account))
  })

  // A shared mailbox's account changes on its own when sending from it is refused or works again; the UI re-requests it.
  onAccountsChanged(accountsChanged)

  // Adds a Microsoft shared mailbox, opened through this account, as an account of its own (shared.ts).
  app.post('/api/accounts/:id/shared', async (req, res) => {
    const saved = await addShared(req.params.id, req.body.email, req.body.name)
    await mail.forget(saved.id)
    await sync.stop(saved.id)
    synced.delete(saved.id)
    res.json(shown(saved))
  })

  // What Google or Microsoft allows the account besides its mail.
  app.get('/api/accounts/:id/permissions', async (req, res) => res.json(await permissions(getAccount(req.params.id))))

  app.get('/api/accounts/:id/largest', async (req, res) => res.json({ largest: await smtp.largest(getAccount(req.params.id)) }))
  // Responds once the account is out of the settings and notifies every window; its sync stops and its mail is deleted in the background.
  app.delete('/api/accounts/:id', (req, res) => {
    getAccount(req.params.id)
    forgetAccount(req.params.id).catch((error) => log.warn('accounts: could not drop all of an account removed', { account: req.params.id, error }))
    accountsChanged()
    res.json({})
  })

  // `ask`: IDs of the permissions the account lacks, requested by signing in again (oauth.ts).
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
