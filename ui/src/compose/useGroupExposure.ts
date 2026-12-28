import type * as React from 'react'
import { useEffect, useMemo, useState } from 'react'
import { addressesIn, addressIn, addressKey, entriesIn, lineWithout } from '../../../server/text/addresses.ts'
import { loadGroups } from '../people/suggestions'
import { useAsked } from '../useCalled'
import { withRecipients } from './recipients'
import type { ContactGroup } from '../../../server/api/people.ts'
import type { Draft } from '../../../server/api/compose.ts'

const MAX_GROUP_MEMBERS_IN_TO_CC = 10

type Scope = {
  draft: Draft
  setDraft: React.Dispatch<React.SetStateAction<Draft>>
  bccRequest: number
  onExposed?: (exposed: boolean) => void
}

function mostExposed(groups: ContactGroup[], { to, cc }: Draft) {
  const visible = new Set([...addressesIn(to), ...addressesIn(cc)])
  return groups
    .map((group) => ({ group, addresses: new Set(group.members.map((m) => addressKey(m.address)).filter((a) => visible.has(a))) }))
    .filter(({ addresses }) => addresses.size > MAX_GROUP_MEMBERS_IN_TO_CC)
    .sort((a, b) => b.addresses.size - a.addresses.size)
    .at(0)
}

export function useGroupExposure({ draft, setDraft, bccRequest, onExposed }: Scope) {
  const [groups, setGroups] = useState<ContactGroup[]>([])
  useAsked(loadGroups, [], setGroups)
  const [settled, setSettled] = useState(false)
  const exposed = useMemo(() => (settled ? undefined : mostExposed(groups, draft)), [draft.to, draft.cc, groups, settled])
  useEffect(() => void onExposed?.(Boolean(exposed)), [Boolean(exposed)])
  useEffect(() => () => onExposed?.(false), [])

  function moveToBcc() {
    if (!exposed) return
    const { addresses } = exposed
    const moved = [...entriesIn(draft.to), ...entriesIn(draft.cc)].filter((entry) => addresses.has(addressIn(entry)))
    setDraft((d) => ({ ...d, to: lineWithout(d.to, addresses), cc: lineWithout(d.cc, addresses), bcc: withRecipients(d.bcc, moved) }))
    setSettled(true)
  }

  useEffect(() => {
    if (bccRequest) moveToBcc()
  }, [bccRequest])

  return { exposed, moveToBcc, leaveExposed: () => setSettled(true) }
}
