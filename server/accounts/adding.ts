import { findAccount, getAccount, saveAccountWithSecret, type Account } from './accounts.ts'
import { loginError } from './discover.ts'
import { PERMISSIONS, permissions, type Provider, type SignIn } from './oauth.ts'
import { signedInAgain } from '../forget.ts'
import { hookable } from '../hookable.ts'
import * as log from '../log.ts'
import * as imap from '../mail/imap.ts'
import * as smtp from '../mail/send.ts'
import { refusal } from '../refusal.ts'
import { addressKey } from '../text/addresses.ts'
import { forgetAccount } from '../removing.ts'
import { t } from '../text/words.ts'
import type { NewAccount } from '../api/accounts.js'
import type { MailAccount } from '../mail/imap.ts'

export const servers = (account: Pick<Account, 'kind' | 'imap' | 'smtp'> & { id?: string }) => ({ account: account.id, kind: account.kind, imap: `${account.imap?.host}:${account.imap?.port}`, smtp: `${account.smtp?.host}:${account.smtp?.port}` })

export async function addPasswordAccount({ password, ...fields }: NewAccount) {
  const account = { ...fields, kind: 'password' as const, email: addressKey(fields.email) } as MailAccount & NewAccount
  for (const [which, verify] of [['imap', imap.verify], ['smtp', smtp.verify]] as const) {
    await verify(account, password).catch((error) => {
      log.warn('accounts: could not sign in', { ...servers(account), which, error })
      const refused = loginError(error, account, which) as Error & { servers?: boolean }
      throw refusal(400, refused.message, { servers: refused.servers })
    })
  }
  return started(saveAccountWithSecret(account, password), 'accounts: added')
}

const fitsHere = (server: { host?: unknown; port?: unknown } | undefined) => typeof server?.host === 'string' && server.host !== '' && Number.isInteger(server.port)

export async function takeHanded(id: string, account: Account | undefined, secret: unknown) {
  const fits =
    /^[\w-]{1,100}$/.test(id) &&
    typeof account?.email === 'string' &&
    account.email !== '' &&
    typeof account.kind === 'string' &&
    fitsHere(account.imap) &&
    fitsHere(account.smtp) &&
    (account.via ? typeof account.via === 'string' && Boolean(findAccount(account.via)) && secret === undefined : typeof secret === 'string')
  if (!fits) throw refusal(400, t('An account needs an address, kind and secret.'))
  const known = findAccount(id)
  if (known && known.email !== account.email) await forgetAccount(known.id)
  return started(saveAccountWithSecret({ ...account, id }, account.via ? undefined : (secret as string)), 'link: took an account')
}

export async function leftOut({ accountId, again, asked }: Pick<SignIn, 'again' | 'asked'> & { accountId: string }) {
  const account = getAccount(accountId)
  const wanted = new Set(again ? asked : PERMISSIONS[account.kind as Provider].filter((permission) => permission.atSignIn).map((permission) => permission.id))
  return (await permissions(account)).filter((permission) => !permission.granted && !permission.admin && wanted.has(permission.id)).map((permission) => permission.what)
}

const arrival = hookable({ watch: () => {} })
export const onArrival = arrival.onWrite

export async function arrived(accountId: string) {
  await signedInAgain(accountId)
  arrival.hooks.watch()
}

async function started(saved: Account, said: string) {
  await arrived(saved.id)
  log.info(said, servers(saved))
  return saved
}
