import { getAccount, listAccounts, updateAccount } from '../accounts/accounts.ts'
import { addPasswordAccount, arrived, leftOut } from '../accounts/adding.ts'
import { discover } from '../accounts/discover.ts'
import { notice } from '../accounts/notice.ts'
import { forgetAccount } from '../removing.ts'
import * as log from '../log.ts'
import { finishSignIn, pastedCallback, permissions, signInStatus, startSignIn, type Callback, type SignIn } from '../accounts/oauth.ts'
import { addShared, onAccountsChanged } from '../mail/sharedMailboxes.ts'
import * as smtp from '../mail/send.ts'
import { storageOf } from '../mail/storage.ts'
import { t } from '../text/words.ts'
import { identitiesByAccount, shown, type Context } from './shared.ts'
import { routes } from '../api/accounts.ts'
import { serving } from './serving.ts'
import type { Express } from 'express'

export function accountsRoutes(server: Express, { broadcast, listening, openExternal }: Context) {
  const app = serving(server, routes)
  const accountsChanged = () => broadcast({ type: 'accounts' })

  app.get('/api/accounts', (req, res) => res.json(listAccounts().map(shown)))

  app.get('/api/identities', async (req, res) => res.json(await identitiesByAccount()))

  app.post('/api/discover', async (req, res) => res.json(await discover(req.body.email)))

  app.post('/api/accounts', async (req, res) => {
    const saved = await addPasswordAccount(req.body)
    accountsChanged()
    res.json(shown(saved))
  })

  app.patch('/api/accounts/:id', (req, res) => {
    const account = updateAccount(req.params.id, req.body)
    log.info('accounts: changed', { account: account.id })
    accountsChanged()
    res.json(shown(account))
  })

  onAccountsChanged(accountsChanged)

  app.post('/api/accounts/:id/shared', async (req, res) => {
    const saved = await addShared(req.params.id, req.body.email, req.body.name)
    await arrived(saved.id)
    res.json(shown(saved))
  })

  app.get('/api/accounts/:id/permissions', async (req, res) => res.json(await permissions(getAccount(req.params.id))))

  app.get('/api/accounts/:id/largest', async (req, res) => res.json({ largest: await smtp.largest(getAccount(req.params.id)) }))

  app.get('/api/accounts/:id/storage', async (req, res) => res.json({ storage: await storageOf(getAccount(req.params.id)) }))

  app.delete('/api/accounts/:id', (req, res) => {
    getAccount(req.params.id)
    forgetAccount(req.params.id).catch((error) => log.warn('accounts: could not drop all of an account removed', { account: req.params.id, error }))
    accountsChanged()
    res.json({})
  })

  app.post('/api/oauth', (req, res) => {
    const { state, url } = startSignIn(req.body.provider, req.body.email, listening() as number, req.body.ask)
    openExternal?.(url)
    res.json({ state, url, opened: Boolean(openExternal) })
  })

  app.get('/api/oauth/:state', (req, res) => {
    const { status, error, accountId } = signInStatus(req.params.state)
    res.json({ status, error, accountId })
  })

  async function cameBack(callback: Callback): Promise<{ next: string } | { signIn: SignIn & { accountId: string } }> {
    const { next } = await finishSignIn(callback)
    if (next) return { next }
    const signIn = signInStatus(callback.state) as SignIn & { accountId: string }
    accountsChanged()
    arrived(signIn.accountId).catch((error) => log.warn('accounts: could not start anew after signing in', { account: signIn.accountId, error }))
    return { signIn }
  }

  app.post('/api/oauth/:state/callback', async (req, res) => {
    const back = await cameBack(pastedCallback(req.params.state, req.body.address))
    res.json('next' in back ? back : {})
  })

  app.get('/oauth/callback', async (req, res) => {
    try {
      const back = await cameBack(req.query as Callback)
      if ('next' in back) return res.redirect(back.next)
      const missing = await leftOut(back.signIn).catch(() => [])
      res.send(
        notice({
          title: t('You are signed in'),
          text: missing.length ? t('Not everything was allowed. Allow the rest in the account’s settings in Dispatch:') : '',
          list: missing,
          footer: t('Close this tab and go back to Dispatch.'),
        }),
      )
    } catch (error) {
      res.status(400).send(notice({ title: t('Not signed in'), text: (error as Error).message, failed: true }))
    }
  })
}
