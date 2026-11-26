import type { View } from '../app/view'
import type { Favorite } from '../../../server/api/settings.js'

export const favoriteOf = ({ account, folder, role, split, label }: View): Favorite =>
  split ? { search: split } : { ...(account && { account }), ...(folder && { folder }), ...(role && { role }), ...(label && { label }) }

export const favoriteKey = (f: Favorite) => ('search' in f ? `search ${f.search}` : JSON.stringify([f.account ?? '', f.folder ?? '', f.role ?? '', f.label ?? '']))

export const sameFavorite = (a: Favorite, b: Favorite) => favoriteKey(a) === favoriteKey(b)
