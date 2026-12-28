import { useEffect, useState } from 'react'
import { call } from '../api'
import { useAsked } from '../useCalled'
import { cached } from '../cached'
import { t, tn } from '../i18n'
import type { GroupAddress } from '../../../server/api/people.ts'
import type { Person } from '../../../server/api/person.ts'

const known = cached(() => call('GET /api/group-addresses').then((list) => new Map(list.map((g) => [g.address, g]))), new Map<string, GroupAddress>())
const hearing = new Set<(groups: Map<string, GroupAddress>) => void>()

export function askGroupAddressesAgain() {
  known.forget()
  loadGroupAddresses().then((found) => hearing.forEach((hear) => hear(found)))
}
export const loadGroupAddresses = known.load

export function useGroupAddresses() {
  const [groups, setGroups] = useState<Map<string, GroupAddress>>(new Map())
  useAsked(loadGroupAddresses, [], setGroups)
  useEffect(() => {
    hearing.add(setGroups)
    return () => void hearing.delete(setGroups)
  }, [])
  return groups
}

export function groupOf(to: Person[], isOwn: (p: Person) => boolean, groups: Map<string, GroupAddress>) {
  if (!groups.size || to.some(isOwn)) return undefined
  for (const p of to) {
    const group = p.address && groups.get(p.address.toLowerCase())
    if (group) return group
  }
}

const groupKind = (kind: GroupAddress['kind']) => (kind === 'microsoft365' ? t('Microsoft 365 group') : kind === 'distribution' ? t('Distribution list') : t('Group'))

export const aboutGroup = ({ kind, size }: Pick<GroupAddress, 'kind' | 'size'>) => [groupKind(kind), size != null && tn(size, '{n} person', '{n} people')].filter(Boolean).join(' · ')
