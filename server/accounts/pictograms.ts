import { phrase } from '../text/i18n.ts'
import { domainOf, isFreeMail } from '../text/addresses.ts'

export const PICTOGRAMS = [
  { id: 'home', name: phrase('Home') },
  { id: 'work', name: phrase('Work') },
  { id: 'study', name: phrase('Study') },
  { id: 'rocket', name: phrase('Rocket') },
  { id: 'heart', name: phrase('Heart') },
  { id: 'sun', name: phrase('Sun') },
  { id: 'sparkle', name: phrase('Sparkle') },
  { id: 'leaf', name: phrase('Leaf') },
  { id: 'bolt', name: phrase('Bolt') },
  { id: 'flag', name: phrase('Flag') },
  { id: 'book', name: phrase('Books') },
  { id: 'music', name: phrase('Music') },
  { id: 'paw', name: phrase('Paw') },
  { id: 'mountain', name: phrase('Mountain') },
  { id: 'cup', name: phrase('Cup') },
  { id: 'shield', name: phrase('Shield') },
] as const

export type PictogramId = (typeof PICTOGRAMS)[number]['id']

export const isPictogram = (id: unknown): id is PictogramId => PICTOGRAMS.some((p) => p.id === id)

const ACADEMIC_DOMAIN = /\.edu$|\.(edu|ac)\.[a-z]{2}$/

function pictogramOfAddress(address: string): PictogramId {
  const domain = domainOf(address)
  if (ACADEMIC_DOMAIN.test(domain)) return 'study'
  return isFreeMail(domain) ? 'home' : 'work'
}

export const accountPictogram = (account: { email: string; pictogram?: PictogramId | null }): PictogramId => account.pictogram ?? pictogramOfAddress(account.email)
