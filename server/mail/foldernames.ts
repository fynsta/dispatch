// The names a folder of the user's own may have: what the server checks before a folder is made or renamed (folders.ts),
// and what the window checks as the name is typed (ui/src/app/folders.tsx), so that ↵ never takes a name the server would
// refuse. The rules are here alone. Their words are English, marked with `phrase` for both sides' translation tests, and
// each side says them in the language shown from its own table (server/words.ts, ui/src/locales).

const phrase = (text: string) => text

/**
 * Whether Delete takes mail in the folder with this role away for good rather than to Trash: Trash's, and Spam's, as Gmail's
 * Delete forever does. The server deletes it (folders.destinationFor); the window asks first.
 */
export const deletesForGood = (role: string | null | undefined): boolean => role === 'trash' || role === 'spam'

/**
 * The search that lists an account's folder with `role` where the account (of `kind`) has none: Gmail's Done, which is
 * its mail out of the inbox. The server lists it so (sources.roleView); the window shows Done for it.
 */
export const roleSearch = (kind: string | undefined, role: string): string | null => (kind === 'google' && role === 'archive' ? 'in:done' : null)

/** Gmail's longest label, in characters, with the labels it is in. */
export const GMAIL_LONGEST = 225

/** Gmail's folders of its own, such as [Gmail]/Important, and [Gmail] they are in: no labels to put on mail. */
export const GMAIL_OWN = /^\[(?:Gmail|Google Mail)\](?:\/|$)/

/** A name as typed, as the server gets it: a tab is a space, as Gmail makes it, and spaces at either end go. */
export const cleaned = (name: string | null | undefined): string =>
  String(name ?? '')
    .replace(/\t/g, ' ')
    .trim()

/**
 * Why a folder named `name` in the folder `parent` (a path, or null for the top) would be refused, as { text, values }, or
 * null if it would not: it needs a name, without the server's `delimiter` in it (null where it isn't known), and no other
 * folder of `list` ([{ path }]) may have its path, in any case, but `itself`, the folder renamed. On Gmail (`kind`), whose
 * labels these are, no two spaces in a row, and the path no longer than GMAIL_LONGEST.
 */
export function refusal({
  kind,
  list,
  delimiter,
  name,
  parent = null,
  itself = null,
}: {
  kind: string
  list: { path: string }[]
  delimiter: string | null | undefined
  name: string
  parent?: string | null
  itself?: string | null
}): { text: string; values?: Record<string, string | number> } | null {
  const clean = cleaned(name)
  if (!clean) return { text: phrase('A folder needs a name.') }
  if (delimiter && clean.includes(delimiter)) return { text: phrase('A folder’s name can’t have “{delimiter}” in it.'), values: { delimiter } }
  if (kind === 'google' && clean.includes('  ')) return { text: phrase('Gmail takes no two spaces in a row in a label’s name.') }
  const path = [parent, clean].filter(Boolean).join(delimiter ?? '/')
  if (kind === 'google' && path.length > GMAIL_LONGEST) return { text: phrase('Gmail takes labels of up to {n} characters.'), values: { n: GMAIL_LONGEST } }
  if (list.some((f) => f.path.toLowerCase() === path.toLowerCase() && f.path !== itself)) return { text: phrase('There is a folder “{folder}” already.'), values: { folder: path } }
  return null
}
