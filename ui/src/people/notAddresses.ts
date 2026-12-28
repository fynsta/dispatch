import { isRecipient } from '../../../server/text/addresses.ts'
import { listed, t, tn } from '../i18n'

export function notAddresses(entries: string[]): string | null {
  const wrong = entries.filter((entry) => !isRecipient(entry))
  if (!wrong.length) return null
  const addresses = listed(wrong.map((address) => t('“{address}”', { address })))
  return tn(wrong.length, '{addresses} isn’t an email address.', '{addresses} aren’t email addresses.', { addresses })
}
