import { useEffect, useState } from 'react'
import { api, type GroupAddress, type Person } from '../api'
import { t } from '../i18n'

// The group addresses the server knows (see groups.js), fetched once and again after ten minutes, by address, or as new
// mail may have taught it more (`askGroupAddressesAgain`).
let known: { at: number; list: Promise<Map<string, GroupAddress>> } | null = null
const hearing = new Set<(groups: Map<string, GroupAddress>) => void>()

/** Asks the server for the group addresses again, as mail came, and tells those who show them. */
export function askGroupAddressesAgain() {
  known = null
  loadGroupAddresses().then((found) => hearing.forEach((hear) => hear(found)))
}
export function loadGroupAddresses() {
  if (!known || known.at < Date.now() - 10 * 60_000) {
    known = {
      at: Date.now(),
      list: api<GroupAddress[]>('group-addresses')
        .then((list) => new Map(list.map((g) => [g.address, g])))
        .catch(() => ((known = null), new Map())),
    }
  }
  return known.list
}

/** The group addresses known, by address: none until they come. */
export function useGroupAddresses() {
  const [groups, setGroups] = useState<Map<string, GroupAddress>>(new Map())
  useEffect(() => {
    let current = true
    loadGroupAddresses().then((found) => current && setGroups(found))
    hearing.add(setGroups)
    return () => {
      current = false
      hearing.delete(setGroups)
    }
  }, [])
  return groups
}

/** The group a message came to you through: a group address among whom it went to, where none of them is you. */
export function groupOf(to: Person[], isOwn: (p: Person) => boolean, groups: Map<string, GroupAddress>) {
  if (!groups.size || to.some(isOwn)) return undefined
  for (const p of to) {
    const group = p.address && groups.get(p.address.toLowerCase())
    if (group) return group
  }
}

/** What a group address is, in a word or two. */
export const groupKind = (kind: GroupAddress['kind']) => (kind === 'microsoft365' ? t('Microsoft 365 group') : kind === 'distribution' ? t('Distribution list') : t('Group'))
