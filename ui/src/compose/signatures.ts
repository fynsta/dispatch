import type { Draft } from '../../../server/api/compose.js'

/** A signature block: the `-- ` delimiter line followed by the signature. */
export const signatureBlock = (signature?: string) => (signature?.trim() ? `\n\n-- \n${signature.trim()}` : '')

/** Replaces the old signature with the new one after the draft's sender changes, if the draft still contains the old one. */
export function swapSignature(text: string, before?: string, after?: string) {
  const oldBlock = signatureBlock(before)
  // An empty draft gets the new signature even if the old one had none.
  if (!text.trim()) return signatureBlock(after)
  // A reply or forward with nothing written above the quote gets the new signature there.
  if (!oldBlock) return text.startsWith('\n\n') ? signatureBlock(after) + text : text
  // The replacer function keeps a `$` in the signature from being read as a replacement pattern.
  return text.includes(oldBlock) ? text.replace(oldBlock, () => signatureBlock(after)) : text
}

/** The signature of the identity a draft is sent from, falling back to the account's. */
export const signatureOf = (signatures: Record<string, string>, accountId: string, from?: string) =>
  (from && signatures[`${accountId} ${from}`]?.trim()) || signatures[accountId]

/** The signature block of the identity a draft is sent from. */
export const signatureFor = (signatures: Record<string, string>, d: Pick<Draft, 'accountId' | 'from'>) => signatureBlock(signatureOf(signatures, d.accountId, d.from))

/** Offset where the user's own text ends: before the signature block `signature`, if the text still has it. */
export function ownEnd(text: string, signature: string) {
  const at = signature ? text.lastIndexOf(signature) : -1
  return at < 0 ? text.length : at
}
