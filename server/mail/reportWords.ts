import { phrase, type Vars } from '../text/i18n.ts'
import type { Bounce, Receipt } from '../api/mail.js'

type Say = { t: (text: string, vars?: Vars) => string; tn: (n: number, one: string, other: string, vars?: Vars) => string }

/** Why delivery failed, keyed by the codes bounce.ts derives from the report. */
export const WHY: Record<string, string> = {
  address: phrase('There is no such address.'),
  domain: phrase('{domain} takes no mail, or doesn’t exist.'),
  moved: phrase('The address has moved.'),
  off: phrase('The mailbox is turned off.'),
  full: phrase('The mailbox is full.'),
  large: phrase('The message is too large for their server.'),
  silent: phrase('Their server didn’t answer.'),
  late: phrase('It couldn’t be delivered in time.'),
  refused: phrase('Their server refused it.'),
  unproven: phrase('Their server refused it, as it couldn’t tell the message came from you.'),
}

/** Whom a bounce couldn't reach: "Not delivered to anna@example.com", or how many, and "yet" while it is still tried. */
export function notDelivered({ delayed, recipients }: Pick<Bounce, 'delayed' | 'recipients'>, { t, tn }: Say) {
  const [one] = recipients
  if (recipients.length > 1)
    return delayed
      ? tn(recipients.length, 'Not delivered yet to {n} address', 'Not delivered yet to {n} addresses')
      : tn(recipients.length, 'Not delivered to {n} address', 'Not delivered to {n} addresses')
  return delayed ? t('Not delivered yet to {address}', { address: one.address }) : t('Not delivered to {address}', { address: one.address })
}

/** Who a read receipt says did what with the message: "Opened by anna@example.com". */
export const receivedBy = ({ by, disposition }: Pick<Receipt, 'by' | 'disposition'>, { t }: Pick<Say, 't'>) =>
  disposition === 'displayed' ? t('Opened by {address}', { address: by }) : disposition === 'deleted' ? t('Deleted unopened by {address}', { address: by }) : t('Received by {address}', { address: by })
