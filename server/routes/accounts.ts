import { getAccount, listAccounts, saveAccountWithSecret, updateAccount } from '../accounts/accounts.ts'
import { discover, loginError } from '../accounts/discover.ts'
import * as identities from '../accounts/identities.ts'
import { notice } from '../accounts/notice.ts'
import { forgetAccount } from '../accounts/removing.ts'
import { signedInAgain } from '../forget.ts'
import * as log from '../log.ts'
import { finishSignIn, PERMISSIONS, permissions, signInStatus, startSignIn, type SignIn } from '../accounts/oauth.ts'
import { addShared, onAccountsChanged } from '../accounts/shared.ts'
import * as smtp from '../mail/send.ts'
import { t } from '../text/words.ts'
import { misfit, servers, shown, type Context } from './shared.ts'
import type { MailAccount } from '../mail/imap.ts'
import type { App, NewAccount } from '../api/accounts.js'
import * as imap from '../mail/imap.ts'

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
    // Adding an address again updates the same account; an ID from the request would create a different one.
    const { password, id: _, ...fields } = req.body
    const account = { ...fields, kind: 'password' as const, email: fields.email.trim().toLowerCase() } as MailAccount & NewAccount
    // Turns a sign-in refusal into a readable error, flagging whether the server settings should be checked.
    const check = (which: 'imap' | 'smtp', verify: (account: MailAccount, password: string) => Promise<unknown>) => verify(account, password).catch((error) => {
      log.warn('accounts: could not sign in', { ...servers(account), which, error })
      throw loginError(error, account, which)
    })
    try {
      await check('imap', imap.verify)
      await check('smtp', smtp.verify)
    } catch (error) {
      const refused = (error as Error & { servers?: boolean })
      return res.status(400).json({ error: refused.message, servers: refused.servers })
    }
    const saved = saveAccountWithSecret(account, password)
    await signedInAgain(saved.id)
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
      const missing = await leftOut(signIn)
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

/**
 * The permissions this sign-in asked for that the provider did not grant, named as in the account's settings. Those only
 * an admin can grant are left out. Signing in again asks for `asked`; a new account asks for the permissions marked
 * `atSignIn`, which omit some (e.g. Microsoft's calendars).
 */
async function leftOut({ accountId, again, asked }: { accountId: string; again: boolean; asked: string[] }) {
  try {
    const account = getAccount(accountId)
    const wanted = new Set(again ? asked : PERMISSIONS[account.kind as keyof typeof PERMISSIONS].filter((permission) => permission.atSignIn).map((permission) => permission.id))
    return (await permissions(account)).filter((permission) => !permission.granted && !permission.admin && wanted.has(permission.id)).map((permission) => permission.what)
  } catch {
    return []
  }
}
