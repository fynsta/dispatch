import { useEffect, useState } from 'react'
import { call } from '../api'
import { useAsked } from '../useCalled'
import { cached } from './suggestions'
import { t } from '../i18n'
import type { GroupAddress } from '../../../server/api/people.js'
import type { Person } from '../../../server/api/mail.js'

// The server's known group addresses (see groups.js), keyed by address. New mail may reveal more.
const known = cached(() => call('GET /api/group-addresses').then((list) => new Map(list.map((g) => [g.address, g]))), new Map<string, GroupAddress>())
const hearing = new Set<(groups: Map<string, GroupAddress>) => void>()

/** Refetches the group addresses (new mail arrived) and notifies subscribers. */
export function askGroupAddressesAgain() {
  known.forget()
  loadGroupAddresses().then((found) => hearing.forEach((hear) => hear(found)))
}
export const loadGroupAddresses = known.load

/** The known group addresses by address; empty until loaded. */
export function useGroupAddresses() {
  const [groups, setGroups] = useState<Map<string, GroupAddress>>(new Map())
  useAsked(loadGroupAddresses, [], setGroups)
  useEffect(() => {
    hearing.add(setGroups)
    return () => void hearing.delete(setGroups)
  }, [])
  return groups
}

/** The group a message reached you through: a group address among the recipients when none of the recipients is you. */
export function groupOf(to: Person[], isOwn: (p: Person) => boolean, groups: Map<string, GroupAddress>) {
  if (!groups.size || to.some(isOwn)) return undefined
  for (const p of to) {
    const group = p.address && groups.get(p.address.toLowerCase())
    if (group) return group
  }
}

/** Display name of a group address kind. */
export const groupKind = (kind: GroupAddress['kind']) => (kind === 'microsoft365' ? t('Microsoft 365 group') : kind === 'distribution' ? t('Distribution list') : t('Group'))
