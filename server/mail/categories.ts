import type { Account } from '../accounts/accounts.ts'
import { accountName } from '../accounts/names.ts'
import { graph, graphPages } from '../accounts/apis.ts'
import { MAIL_WRITE_SCOPE, odataText } from '../accounts/graph.ts'
import { bracketed } from '../text/addresses.ts'
import { sameName } from '../text/fold.ts'
import { t } from '../text/words.ts'
import * as log from '../log.ts'
import { onForget } from '../forget.ts'
import * as cachedLabels from './cacheLabels.ts'
import { FOLDER_COLORS, folderColorOf } from './foldercolors.ts'
import { graphMessages } from './graphmail.ts'
import { settings, updateSettings } from '../settings.ts'
import type { Label } from '../api/mail.js'
import type { Favorite } from '../api/settings.js'

const OUTLOOK_COLORS = [
  '#e74856', '#ff8c00', '#ab620d', '#e8c300', '#4fb14c', '#00b294', '#8e9e3d', '#3a96dd', '#8764b8', '#c239b3', '#7a8b99', '#4c5c6b', '#a0a0a0',
  '#6b6b6b', '#3b3b3b', '#a4262c', '#ca5010', '#8e562e', '#c19c00', '#107c10', '#038387', '#5c6b2a', '#004e8c', '#5c2e91', '#881798',
]

type Category = { id: string; name: string; preset: number | null }
type Tagged = { id: string; internetMessageId?: string; categories: string[] }
type Change = { add?: string[]; remove?: string[] }

const CATEGORIES = 'me/outlook/masterCategories'

const lastRead: Map<string, Map<string, string[]>> = new Map()
onForget((accountId: string) => lastRead.delete(accountId))

const presetIn = (color: unknown) => {
  const found = /^preset(\d+)$/.exec(String(color))
  return found ? Number(found[1]) : null
}

const graphPreset = (preset: number | null) => (preset === null ? 'none' : `preset${preset}`)

const graphPresetOf = (color: string | null) => graphPreset(folderColorOf(color)?.outlook ?? null)

export const outlookColor = (preset: number | null) => (preset === null ? null : (OUTLOOK_COLORS[preset] ?? null))

const labelColor = (preset: number | null) => FOLDER_COLORS.find((c) => c.outlook === preset)?.color ?? outlookColor(preset)

export async function categories(account: Account): Promise<Category[]> {
  const { value = [] } = await graph(account, CATEGORIES)
  return value.flatMap((c: { id: string; displayName?: string; color?: string }) => (c.displayName ? [{ id: c.id, name: c.displayName, preset: presetIn(c.color) }] : []))
}

export async function labels(account: Account): Promise<Label[]> {
  try {
    return (await categories(account)).map((c) => ({ name: c.name, color: labelColor(c.preset) }))
  } catch (error) {
    log.failing(`categories ${account.id}`, 'categories: could not read Outlook’s categories', { account: account.id, error })
    return []
  }
}

async function categoryNamed(account: Account, name: string) {
  const found = (await categories(account)).find((c) => sameName(c.name, name))
  if (!found) throw new Error(t('{account} has no label “{name}”.', { account: accountName(account), name }))
  return found
}

const categoryPath = (category: Category) => `${CATEGORIES}/${encodeURIComponent(category.id)}`

async function refuseTaken(account: Account, name: string) {
  if ((await categories(account)).some((c) => sameName(c.name, name))) throw new Error(t('There is a label “{name}” already.', { name }))
}

export async function makeCategory(account: Account, name: string, color: string | null = null) {
  await refuseTaken(account, name)
  await graph(account, CATEGORIES, { method: 'POST', body: { displayName: name.trim(), color: graphPresetOf(color) } })
}

export async function colorCategory(account: Account, name: string, color: string | null) {
  await graph(account, categoryPath(await categoryNamed(account, name)), { method: 'PATCH', body: { color: graphPresetOf(color) } })
}

// Outlook keeps a category's name for good once it is made.
export async function renameCategory(account: Account, from: string, to: string) {
  const old = await categoryNamed(account, from)
  if (!sameName(from, to)) await refuseTaken(account, to)
  await graph(account, CATEGORIES, { method: 'POST', body: { displayName: to.trim(), color: graphPreset(old.preset) } })
  await replaceOnMail(account, old.name, to.trim())
  await graph(account, categoryPath(old), { method: 'DELETE' })
  replaceInFavorites(account, old.name, to.trim())
}

export async function changeCategory(account: Account, name: string, change: { to?: string; color?: string | null }) {
  if (change.to) await renameCategory(account, name, change.to)
  if ('color' in change) await colorCategory(account, change.to ?? name, change.color ?? null)
}

export async function deleteCategory(account: Account, name: string) {
  const old = await categoryNamed(account, name)
  await replaceOnMail(account, old.name, null)
  await graph(account, categoryPath(old), { method: 'DELETE' })
  replaceInFavorites(account, old.name, null)
}

function replaceInFavorites(account: Account, from: string, to: string | null) {
  const { sidebar = {} } = settings()
  const isIt = (f: Favorite) => !('search' in f) && f.account === account.id && f.label === from
  if (!sidebar.favorites?.some(isIt)) return
  updateSettings({ sidebar: { ...sidebar, favorites: sidebar.favorites.flatMap((f: Favorite) => (isIt(f) ? (to ? [{ ...f, label: to }] : []) : [f])) } })
}

async function taggedWith(account: Account, name: string): Promise<Tagged[]> {
  const filter = `categories/any(c:c eq ${odataText(name)})`
  const { items } = await graphPages((url) => graph(account, url), `me/messages?$filter=${encodeURIComponent(filter)}&$select=id,internetMessageId,categories&$top=250`)
  return items
}

const setCategories = (account: Account, id: string, list: string[]) =>
  graph(account, `me/messages/${encodeURIComponent(id)}`, { method: 'PATCH', body: { categories: list }, scope: MAIL_WRITE_SCOPE })

const withChange = (list: string[], { add = [], remove = [] }: Change) => [...new Set([...list.filter((c) => !remove.some((r) => sameName(r, c))), ...add])]

async function replaceOnMail(account: Account, from: string, to: string | null) {
  for (const m of await taggedWith(account, from)) await setCategories(account, m.id, withChange(m.categories, { remove: [from], add: to ? [to] : [] }))
  cachedLabels.renameLabel(account.id, from, to)
  lastRead.delete(account.id)
}

export async function label(account: Account, conversations: { ids?: string[] }[], change: Change) {
  for (const messageId of new Set(conversations.flatMap((c) => c.ids ?? []))) {
    for (const m of (await graphMessages(account, messageId, { select: 'id,categories', scope: MAIL_WRITE_SCOPE })) as Tagged[]) {
      const next = withChange(m.categories, change)
      if (JSON.stringify(next) !== JSON.stringify(m.categories)) await setCategories(account, m.id, next)
    }
  }
  lastRead.delete(account.id)
}

export async function copyLabels(account: Account) {
  const byMessage: Map<string, Set<string>> = new Map()
  for (const { name } of await categories(account)) {
    for (const m of await taggedWith(account, name)) {
      if (!m.internetMessageId) continue
      const id = bracketed(m.internetMessageId)
      const kept = byMessage.get(id) ?? byMessage.set(id, new Set()).get(id)!
      m.categories.forEach((c) => kept.add(c))
    }
  }
  const read = new Map([...byMessage].map(([id, list]) => [id, [...list].sort()]))
  lastRead.set(account.id, read)
  return cachedLabels.putLabelsById(account.id, read)
}

export function copyLabelsInto(account: Account, path: string) {
  const read = lastRead.get(account.id)
  return read ? cachedLabels.putLabelsById(account.id, read, path) : 0
}
