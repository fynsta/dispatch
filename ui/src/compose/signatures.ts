import { splitTextQuote } from '../../../server/mail/quoting.ts'
import type { Draft } from '../../../server/api/compose.ts'

export const signatureBlock = (signature?: string) => (signature?.trim() ? `\n\n-- \n${signature.trim()}` : '')

export function swapSignature(text: string, before?: string, after?: string) {
  const oldBlock = signatureBlock(before)
  if (!text.trim()) return signatureBlock(after)
  if (!oldBlock) return withSignature(text, signatureBlock(after))
  // The replacer function keeps a `$` in the signature from being read as a replacement pattern.
  return text.includes(oldBlock) ? text.replace(oldBlock, () => signatureBlock(after)) : text
}

function withSignature(text: string, block: string) {
  const { own, quote } = splitTextQuote(text, '', true) ?? { own: text.trimEnd(), quote: '' }
  if (!block || /^-- $/m.test(own)) return text
  return `${own}${block}${quote && `\n\n${quote}`}`
}

export const signatureOf = (signatures: Record<string, string>, accountId: string, from?: string) =>
  (from && signatures[`${accountId} ${from}`]?.trim()) || signatures[accountId]

export const signatureBlockOf = (signatures: Record<string, string>, d: Pick<Draft, 'accountId' | 'from'>) => signatureBlock(signatureOf(signatures, d.accountId, d.from))

export function ownEnd(text: string, signature: string) {
  const at = signature ? text.lastIndexOf(signature) : -1
  return at < 0 ? text.length : at
}

export function withoutSignature(text: string, signature: string) {
  const at = ownEnd(text, signature)
  return text.slice(0, at) + text.slice(at + signature.length)
}
