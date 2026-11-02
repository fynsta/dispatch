// Rules for folder names, checked by the server before creating or renaming a folder (folders.ts) and by the window while
// typing (ui/src/app/folders.tsx), so the window never accepts a name the server refuses. The messages are English,
// marked with `phrase` for the translation tests; each side translates them from its own table (server/words.ts,
// ui/src/locales).

const phrase = (text: string) => text

/** Whether Delete in the folder with this role removes mail permanently instead of moving it to Trash (Trash and Spam). */
export const deletesForGood = (role: string | null | undefined): boolean => role === 'trash' || role === 'spam'

/**
 * The search that stands in for a role folder the account kind lacks: on Gmail, Done is mail outside the inbox
 * (`in:done`). Used by sources.roleView on the server and by the window to show Done.
 */
export const roleSearch = (kind: string | undefined, role: string): string | null => (kind === 'google' && role === 'archive' ? 'in:done' : null)

/** Gmail's maximum label length in characters, counting parent labels. */
export const GMAIL_LONGEST = 225

/** Gmail's system folders (`[Gmail]` and its children such as [Gmail]/Important), which can't be used as labels. */
export const GMAIL_OWN = /^\[(?:Gmail|Google Mail)\](?:\/|$)/

/** A typed name normalized the way Gmail does: tabs become spaces, outer whitespace is trimmed. */
export const cleaned = (name: string | null | undefined): string =>
  String(name ?? '')
    .replace(/\t/g, ' ')
    .trim()

/**
 * Why a folder called `name` under `parent` (a path, null for top level) would be refused, as { text, values }; null if
 * it is fine. Rules: the name is non-empty and doesn't contain the server's `delimiter` (when known); no other folder in
 * `list` has the same path, case-insensitively, except `itself` (the folder being renamed). On Gmail: no double spaces,
 * and the path is at most GMAIL_LONGEST characters.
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
