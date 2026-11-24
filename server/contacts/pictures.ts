import * as addressBooks from './addressbooks.ts'
import * as log from '../log.ts'
import { t } from '../text/words.ts'
import * as scheduler from '../scheduler.ts'
import { photoAt } from './photos.ts'
import type { Photo, PhotoData } from './photos.ts'
import { CONTACTS_EVERY, keeper, RETRY } from './kept.ts'
import { everyonesPeople, lookedUp, peopleOf, savedContacts, savedInBooks } from './saved.ts'
import { withSources } from './sources.ts'
import { mayRead, whenShownAgain } from '../onScreen.ts'
import { DAY_MS } from '../text/dates.ts'
import { addressKey } from '../text/addresses.ts'

// People's pictures by address, for mail and the person panel, from what the contacts read (saved.ts) know: a Google
// contact's link, Outlook's and CardDAV's bytes, a Microsoft colleague's or a directory's. Linked ones are downloaded and
// kept, to show offline.
const DOWNLOADED_FRESH = 7 * DAY_MS

/** The picture of whoever has `address`, if any source knows one; one a source links to is downloaded once and kept, to show offline. */
export async function pictureOf(address: string): Promise<PhotoData | undefined> {
  const photo = await photoOf(address)
  if (!photo || !('url' in photo)) return photo
  return download(photo.url)
}

// By the link a source gives: the picture there.
const downloads = keeper('downloaded pictures')

/** The picture at `url`, downloaded again once a week at most. */
const download = (url: string) =>
  downloads.get<PhotoData | undefined>(url, async () => {
    const found = await photoAt(url)
    if (!found) throw new Error(t('The picture could not be downloaded.'))
    return found
  }, { fresh: DOWNLOADED_FRESH, retry: RETRY, fallback: undefined, failed: (error) => log.failing('pictures download', 'pictures: could not download one', { error }) })

/** Downloads every picture the contacts link to, one at a time, and forgets those no longer linked to. */
export async function downloadPictures() {
  const links = new Set<string>()
  const add = (photo?: Photo | null) => photo && 'url' in photo && links.add(photo.url)
  for (const { pictures } of await everyonesPeople()) for (const photo of pictures?.values() ?? []) add(photo)
  for (const { photo } of (await savedInBooks()).values()) add(photo)
  downloads.drop((url) => !links.has(url))
  for (const url of links) await download(url)
}

/** The picture of whoever has `address` as its source gives it: { url } from Google, { type, data } from Microsoft and CardDAV. */
export async function photoOf(address: string): Promise<Photo | undefined> {
  address = addressKey(address)
  if (!address.includes('@')) return
  for (const { pictures } of await Promise.all(withSources().filter(({ source }) => source.listsPictures).map(peopleOf))) {
    const photo = pictures?.get(address)
    if (photo) return photo
  }
  const card = (await savedInBooks()).get(address)?.photo
  if (card) return card
  for (const photo of await lookedUp('pictures', address, (source) => source.picture)) if (photo) return photo
  return (await addressBooks.lookup(address))?.photo ?? undefined
}

/**
 * Reads the saved contacts now and every few minutes, so mail names people as they are saved even when nothing else
 * reads them, and downloads their pictures, to show offline.
 */
export function keepContactsCurrent() {
  const read = async () => {
    await savedContacts().catch((error) => log.warn('contacts: could not read the saved names', { error }))
    await downloadPictures().catch((error) => log.warn('contacts: could not download the pictures', { error }))
  }
  void read()
  scheduler.every(CONTACTS_EVERY, () => mayRead('contacts') && void read())
  whenShownAgain('contacts', read)
}
