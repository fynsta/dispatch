import type { View } from '../app/view'
import type { Favorite } from '../../../server/api/settings.js'

export const favoriteOf = ({ account, folder, role, split }: View): Favorite =>
  split ? { search: split } : { ...(account && { account }), ...(folder && { folder }), ...(role && { role }) }

export const favoriteKey = (f: Favorite) => ('search' in f ? `search ${f.search}` : JSON.stringify([f.account ?? '', f.folder ?? '', f.role ?? '']))

export const sameFavorite = (a: Favorite, b: Favorite) => favoriteKey(a) === favoriteKey(b)
