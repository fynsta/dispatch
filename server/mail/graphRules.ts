import { graph } from '../accounts/apis.ts'
import { graphFolders, type GraphFolders } from './graphmail.ts'
import { either, t } from '../text/words.ts'
import type { Account } from '../accounts/accounts.ts'
import { describeFilter } from './filterwords.ts'
import { tokens } from '../query.ts'
import { listed, readRule, type Listed, type NewRule, type Rule } from './rules.ts'

type GraphRule = { id: string; displayName?: string; sequence?: number; conditions?: Record<string, any>; actions?: Record<string, any>; exceptions?: Record<string, unknown>; isEnabled?: boolean }

export async function list(account: Account): Promise<Listed> {
  const rules: GraphRule[] = (await graph(account, 'me/mailFolders/inbox/messageRules')).value ?? []
  const folders = await graphFolders(account)
  return listed(rules, (r) => filterOfRule(r, folders), (r) => r.displayName || 'A rule made in Outlook')
}

function filterOfRule({ id, conditions = {}, actions = {}, exceptions, isEnabled }: GraphRule, folders: GraphFolders) {
  const KNOWN: Record<string, 'from' | 'to' | 'subject' | 'words'> = { senderContains: 'from', recipientContains: 'to', subjectContains: 'subject', bodyOrSubjectContains: 'words' }
  const one = (v: unknown) => Array.isArray(v) && v.length === 1
  const excepted = Object.entries(exceptions ?? {}).filter(([, v]) => v != null && !(Array.isArray(v) && !v.length))
  if (excepted.some(([k, v]) => k !== 'bodyOrSubjectContains' || !Array.isArray(v))) return null
  if (isEnabled === false) return null
  const when: Rule['when'] = {}
  if (excepted.length) when.unless = (excepted[0][1] as string[]).map((w) => (/\s/.test(w) ? `"${w}"` : w)).join(' ')
  for (const [k, v] of Object.entries(conditions)) {
    if (v == null || (Array.isArray(v) && !v.length)) continue
    if (KNOWN[k] && one(v)) when[KNOWN[k]] = v[0]
    else if (k === 'fromAddresses' && one(v) && v[0]?.emailAddress?.address) when.sender = v[0].emailAddress.address.toLowerCase()
    else if (k === 'hasAttachments' && v === true) when.attachment = true
    else return null
  }
  const then: Rule['then'] = {}
  for (const [k, v] of Object.entries(actions)) {
    if (v == null || v === false || (Array.isArray(v) && !v.length)) continue
    if (k === 'markAsRead') then.read = true
    else if (k === 'delete') then.trash = true
    else if (k === 'stopProcessingRules') continue
    else if (k === 'moveToFolder' && v === folders.archive) then.archive = true
    else if (k === 'moveToFolder' && folders.byId.has(v)) then.folder = folders.byId.get(v)
    else if ((k === 'redirectTo' || k === 'forwardTo') && one(v) && v[0]?.emailAddress?.address && !then.forward) then.forward = v[0].emailAddress.address.toLowerCase()
    else return null
  }
  return readRule(id, when, then)
}

export async function save(account: Account, { when, then, name }: NewRule, id?: string | null): Promise<string> {
  const folders = await graphFolders(account)
  const junk = [...folders.builtIn].find(([, name]) => name === 'junkemail')?.[0] ?? null
  const folderId = then.folder ? folders.byPath.get(then.folder.toLowerCase()) : then.archive ? folders.archive : then.spam ? junk : null
  if ((then.folder || then.archive) && !folderId) throw new Error(then.folder ? t('Outlook has no folder “{folder}”.', { folder: then.folder }) : t('Outlook has no Archive folder.'))
  const existing = id ? null : (await graph(account, 'me/mailFolders/inbox/messageRules')).value ?? []
  const body = {
    displayName: name ?? describeFilter({ when, then }, { t, either }),
    isEnabled: true,
    ...(existing && { sequence: Math.max(0, ...existing.map((r: GraphRule) => r.sequence ?? 0)) + 1 }),
    conditions: {
      ...(when.from && { senderContains: [when.from] }),
      ...((when.senders || when.sender) && { fromAddresses: (when.senders ?? [when.sender]).map((address) => ({ emailAddress: { address } })) }),
      ...(when.to && { recipientContains: [when.to] }),
      ...(when.subject && { subjectContains: [when.subject] }),
      ...(when.words && { bodyOrSubjectContains: [when.words] }),
      ...(when.attachment && { hasAttachments: true }),
    },
    ...((when.unless || id) && { exceptions: when.unless ? { bodyOrSubjectContains: tokens(when.unless).map((token) => token.value) } : {} }),
    actions: {
      ...(folderId && { moveToFolder: folderId }),
      ...(then.read && { markAsRead: true }),
      // A mailbox without a Junk folder sends mail that would go there to Deleted Items.
      ...((then.trash || (then.spam && !junk)) && { delete: true }),
      ...(then.forward && { redirectTo: [{ emailAddress: { address: then.forward } }] }),
    },
  }
  if (!id) return (await graph(account, 'me/mailFolders/inbox/messageRules', { method: 'POST', body })).id
  await graph(account, `me/mailFolders/inbox/messageRules/${encodeURIComponent(id)}`, { method: 'PATCH', body })
  return id
}

export const remove = (account: Account, id: string): Promise<unknown> => graph(account, `me/mailFolders/inbox/messageRules/${encodeURIComponent(id)}`, { method: 'DELETE' })
