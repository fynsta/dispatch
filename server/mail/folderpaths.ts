import { gmail } from '../accounts/apis.ts'
import type { Account } from '../accounts/accounts.ts'
import * as log from '../log.ts'
import { settings, updateSettings } from '../settings.ts'
import { t } from '../text/words.ts'
import type { Favorite, Settings } from '../api/settings.js'
import { folderColorOf } from './foldercolors.ts'
import { foldKey } from './foldernames.ts'
import { forgetGraphFolders } from './graphmail.ts'
import { filters, forgetLabels, labels, saveFilter } from './mailbox.ts'
import { labelsAreFolders, providerOf } from './providers.ts'

export async function folderColors(account: Account): Promise<Record<string, string>> {
  if (labelsAreFolders(account)) {
    try {
      return Object.fromEntries((await labels(account)).flatMap((l) => (l.type === 'user' && l.color?.backgroundColor ? [[l.name, l.color.backgroundColor]] : [])))
    } catch (error) {
      log.failing(`labels ${account.id}`, 'mailbox: could not read Gmail’s labels', { account: account.id, error })
      return {}
    }
  }
  return settings().folderColors?.[account.id] ?? {}
}

export function folderColor(color: unknown) {
  if (color !== null && !folderColorOf(color)) throw new Error(t('That is not one of the colors a folder can have.'))
  return color as string | null
}

export async function setFolderColor(account: Account, path: string, color: string | null) {
  const choice = folderColorOf(folderColor(color))
  if (labelsAreFolders(account)) {
    const label = (await labels(account, { fresh: true })).find((l) => l.name === path && l.type === 'user')
    if (!label) throw new Error(t('Only labels of your own have colors in Gmail.'))
    await gmail(account, `labels/${encodeURIComponent(label.id)}`, { method: 'PATCH', body: { color: choice ? { backgroundColor: choice.color, textColor: choice.text } : null } })
    forgetLabels(account.id)
  } else {
    const all = settings().folderColors ?? {}
    const { [path]: _, ...rest } = all[account.id] ?? {}
    updateSettings({ folderColors: { ...all, [account.id]: color ? { ...rest, [path]: color } : rest } })
  }
  log.info('mailbox: set a folder color', { account: account.id })
}

type Moved = { from: string; to: string | null }[]

export function pathAfter(moved: Moved) {
  const changed: Map<string | null | undefined, string | null> = new Map(moved.map((m) => [m.from, m.to]))
  return (path: string | null | undefined) => (changed.has(path) ? changed.get(path) : path)
}

type After = ReturnType<typeof pathAfter>
type Sidebar = NonNullable<Settings['sidebar']>

export const orderAfter = (order: string[] | undefined, after: After) => order?.map(after).filter((path) => path != null)

export function placesAfter(sidebar: Sidebar, accountId: string, after: After): Pick<Sidebar, 'collapsed' | 'favorites'> {
  const ours = foldKey(accountId, '')
  const collapsed = sidebar.collapsed?.flatMap((key: string) => {
    if (!key.startsWith(ours)) return [key]
    const to = after(key.slice(ours.length))
    return to ? [foldKey(accountId, to)] : []
  })
  const favorites = sidebar.favorites?.flatMap((f: Favorite) => {
    if (!('folder' in f) || f.account !== accountId) return [f]
    const to = after(f.folder)
    return to ? [{ ...f, folder: to }] : []
  })
  return { ...(collapsed && { collapsed }), ...(favorites && { favorites }) }
}

export function pathsChanged(account: Account, moved: Moved) {
  forgetLabels(account.id)
  forgetGraphFolders(account.id)
  const after = pathAfter(moved)
  const { folderColors = {}, sidebar = {} } = settings()
  const colors = Object.entries(folderColors[account.id] ?? {}).flatMap(([path, color]) => (after(path) ? [[after(path), color]] : []))
  const order = orderAfter(sidebar.folders?.[account.id], after)
  const places = placesAfter(sidebar, account.id, after)
  updateSettings({
    ...(!labelsAreFolders(account) && folderColors[account.id] && { folderColors: { ...folderColors, [account.id]: Object.fromEntries(colors) } }),
    ...((order || places.collapsed || places.favorites) && {
      sidebar: { ...sidebar, ...(order && { folders: { ...sidebar.folders, [account.id]: order } }), ...places },
    }),
  })
}

export async function foldersChanged(account: Account, moved: Moved) {
  pathsChanged(account, moved)
  const after = pathAfter(moved)
  if (!moved.some((m) => m.to) || typeof providerOf(account).keeper === 'object') return
  try {
    const { where, rules } = await filters(account)
    if (where !== 'sieve' && where !== 'dispatch') return
    for (const rule of rules.filter((r) => r.then.folder && after(r.then.folder) && after(r.then.folder) !== r.then.folder)) {
      await saveFilter(account, { ...rule, then: { ...rule.then, folder: after(rule.then.folder) as string } }, rule.id)
    }
  } catch (error) {
    log.warn('mailbox: could not point filters at a renamed folder', { account: account.id, error })
  }
}
