import type { Account } from '../accounts/accounts.ts'
import { original } from './messages.ts'
import { compose, deliver } from './send.ts'
import { prefixed } from './subjects.ts'
import { t } from '../text/words.ts'

export async function forwardCopy(account: Account, message: { uid: number; subject?: string | null }, to: string) {
  const source = await original(account, 'INBOX', message.uid)
  if (!source) return
  const attached = { filename: 'message.eml', contentType: 'message/rfc822', content: source.toString('base64'), size: source.length }
  const raw = await compose(account, { to, subject: prefixed('Fwd:', message.subject ?? ''), text: t('Forwarded by a filter.'), attachments: [attached] })
  await deliver(account, raw, { from: account.email, recipients: [to], toSent: false })
}
