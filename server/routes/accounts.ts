import { getAccount, listAccounts, updateAccount } from '../accounts/accounts.ts'
import { addPasswordAccount, leftOut } from '../accounts/adding.ts'
import { discover } from '../accounts/discover.ts'
import * as identities from '../mail/identities.ts'
import { notice } from '../accounts/notice.ts'
import { forgetAccount } from '../removing.ts'
import { signedInAgain } from '../forget.ts'
import * as log from '../log.ts'
import { finishSignIn, PERMISSIONS, permissions, signInStatus, startSignIn, type SignIn } from '../accounts/oauth.ts'
import { addShared, onAccountsChanged } from '../mail/sharedMailboxes.ts'
import * as smtp from '../mail/send.ts'
import { t } from '../text/words.ts'
import { misfit, shown, type Context } from './shared.ts'
import type { App } from '../api/accounts.js'

/** Routes for accounts: adding, changing and removing them, server discovery, and signing in to Google and Microsoft. */
export function accountsRoutes(app: App, { broadcast, listening, openExternal, watchAll }: Context) {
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
    // An ID from the request would make a different account of an address added again.
    const { id: _, ...fields } = req.body
    const saved = await addPasswordAccount(fields)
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
    await signedInAgain(saved.id)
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

  app.get('/oauth/callback', async (req, res) => {
    try {
      const { next } = await finishSignIn(req.query as Parameters<typeof finishSignIn>[0])
      if (next) return res.redirect(next)
      // `finishSignIn` rejects unknown states, so the sign-in exists and has its account here.
      const signIn = signInStatus(String(req.query.state)) as SignIn & { accountId: string }
      signedInAgain(signIn.accountId).then(watchAll, (error) => log.warn('accounts: could not start anew after signing in', { account: signIn.accountId, error }))
      const missing = await leftOut(signIn).catch(() => [])
      res.send(
        notice({
          title: t('You are signed in'),
          text: missing.length ? t('Not everything Dispatch asked for was allowed. The account’s settings in Dispatch list what is missing, and ask for it again:') : '',
          list: missing,
          footer: t('Close this tab and go back to Dispatch.'),
        }),
      )
    } catch (error) {
      res.status(400).send(notice({ title: t('Not signed in'), text: (error as Error).message, failed: true }))
    }
  })
}
