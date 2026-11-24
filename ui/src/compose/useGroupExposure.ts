import type * as React from 'react'
import { useEffect, useMemo, useState } from 'react'
import { addressesIn, addressIn, entriesIn, lineWithout } from '../../../server/text/addresses.ts'
import { loadGroups } from '../people/suggestions'
import type { ContactGroup } from '../../../server/api/people.js'
import type { Draft } from '../../../server/api/compose.js'

const MAX_GROUP_MEMBERS_IN_TO_CC = 10

type Scope = {
  draft: Draft
  setDraft: React.Dispatch<React.SetStateAction<Draft>>
  showCopies: () => void
  bccRequest: number
  onExposed?: (exposed: boolean) => void
}

export function useGroupExposure({ draft, setDraft, showCopies, bccRequest, onExposed }: Scope) {
  const [contactGroups, setContactGroups] = useState<ContactGroup[]>([])
  useEffect(() => void loadGroups().then(setContactGroups), [])
  const [exposureSettled, setExposureSettled] = useState(false)
  const exposed = useMemo(() => {
    if (exposureSettled || !contactGroups.length) return undefined
    const open = new Set([draft.to, draft.cc].flatMap(addressesIn))
    let most: { group: ContactGroup; addresses: Set<string> } | undefined
    for (const group of contactGroups) {
      const addresses = new Set(group.members.map((m) => m.address.toLowerCase()).filter((a) => open.has(a)))
      if (addresses.size > MAX_GROUP_MEMBERS_IN_TO_CC && addresses.size > (most?.addresses.size ?? 0)) most = { group, addresses }
    }
    return most
  }, [draft.to, draft.cc, contactGroups, exposureSettled])
  useEffect(() => onExposed?.(Boolean(exposed)), [Boolean(exposed)])
  useEffect(() => () => onExposed?.(false), [])

  function moveToBcc() {
    if (!exposed) return
    const moved = [draft.to, draft.cc].flatMap((line) => entriesIn(line ?? '')).filter((r) => exposed.addresses.has(addressIn(r)))
    setDraft((d) => ({ ...d, to: lineWithout(d.to, exposed.addresses), cc: lineWithout(d.cc, exposed.addresses), bcc: [...entriesIn(d.bcc ?? ''), ...moved].join(', ') }))
    showCopies()
    setExposureSettled(true)
  }

  useEffect(() => {
    if (bccRequest) moveToBcc()
  }, [bccRequest])

  return { exposed, moveToBcc, setExposureSettled }
}
