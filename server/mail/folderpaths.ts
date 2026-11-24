import { gmail } from '../accounts/apis.ts'
import type { Account } from '../accounts/accounts.ts'
import * as log from '../log.ts'
import { settings, updateSettings } from '../settings.ts'
import { t } from '../text/words.ts'
import { folderColorOf } from './foldercolors.ts'
import { foldKey } from './foldernames.ts'
import { forgetGraphFolders } from './graphmail.ts'
import { filters, forgetLabels, labels, saveFilter } from './mailbox.ts'
import { providerOf } from './providers.ts'

/*
 * What Dispatch keeps of folders by their path: their colors (Gmail's label colors, which Gmail shows too; elsewhere,
 * where folders have none, kept in Dispatch), the sidebar's order and folding, and filters that move mail to them, all
 * following a folder that is renamed or deleted.
 */

/** The account's folder colors by path: Gmail's label colors, otherwise those set in Dispatch. */
export async function folderColors(account: Account): Promise<Record<string, string>> {
  if (providerOf(account).labels) {
    try {
      return Object.fromEntries((await labels(account)).flatMap((l) => (l.type === 'user' && l.color?.backgroundColor ? [[l.name, l.color.backgroundColor]] : [])))
    } catch (error) {
      log.failing(`labels ${account.id}`, 'mailbox: could not read Gmail’s labels', { account: account.id, error })
      return {}
    }
  }
  return settings().folderColors?.[account.id] ?? {}
}

/** `color` if it is one of FOLDER_COLORS, or null for none; throws otherwise. */
export function folderColor(color: unknown) {
  if (color !== null && !folderColorOf(color)) throw new Error(t('That is not one of the colors a folder can have.'))
  return color as string | null
}

/** Sets a folder's color (one of FOLDER_COLORS, or null for none): in Gmail for a label, otherwise in Dispatch. */
export async function setFolderColor(account: Account, path: string, color: string | null) {
  const choice = folderColorOf(folderColor(color))
  if (providerOf(account).labels) {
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

/** Where each path is after `moved`: its new path, null for a folder deleted, or itself. */
export function pathAfter(moved: Moved) {
  const changed: Map<string | null | undefined, string | null> = new Map(moved.map((m) => [m.from, m.to]))
  return (path: string | null | undefined) => (changed.has(path) ? changed.get(path) : path)
}

/**
 * Updates what Dispatch keeps by folder path after folders were renamed or deleted (`moved` is [{ from, to }], `to` null
 * for a deletion): the colors it stores, the sidebar order and which folders are folded. Gmail and Outlook identify
 * labels and folders by ID, which survives a rename, so a Gmail label keeps its color.
 */
export function pathsChanged(account: Account, moved: Moved) {
  forgetLabels(account.id)
  forgetGraphFolders(account.id)
  const after = pathAfter(moved)
  const { folderColors = {}, sidebar = {} } = settings()
  const colors = Object.entries(folderColors[account.id] ?? {}).flatMap(([path, color]) => (after(path) ? [[after(path), color]] : []))
  const order = sidebar.folders?.[account.id]?.map(after).filter(Boolean)
  const ours = foldKey(account.id, '')
  const collapsed = sidebar.collapsed?.flatMap((key: string) => {
    if (!key.startsWith(ours)) return [key]
    const to = after(key.slice(ours.length))
    return to ? [foldKey(account.id, to)] : []
  })
  updateSettings({
    ...(!providerOf(account).labels && folderColors[account.id] && { folderColors: { ...folderColors, [account.id]: Object.fromEntries(colors) } }),
    ...((order || collapsed) && { sidebar: { ...sidebar, ...(order && { folders: { ...sidebar.folders, [account.id]: order } }), ...(collapsed && { collapsed }) } }),
  })
}

/**
 * Updates everything that refers to folders by path once the server has renamed or deleted them: what `pathsChanged`
 * does, and filters that move mail to those folders where Dispatch or a Sieve script holds them.
 */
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
