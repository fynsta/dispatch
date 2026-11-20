import type * as React from 'react'
import { useEffect, useMemo, useState } from 'react'
import { addressIn } from '../../../server/text/addresses.ts'
import { loadGroups } from '../people/suggestions'
import { recipients } from './drafts'
import type { ContactGroup } from '../../../server/api/people.js'
import type { Draft } from '../../../server/api/compose.js'

// Number of members of one contact group allowed in To and Cc before the composer warns.
const EXPOSED = 10

type Scope = {
  draft: Draft
  setDraft: React.Dispatch<React.SetStateAction<Draft>>
  /** Shows the Cc and Bcc fields. */
  showCopies: () => void
  /** Changes to move the exposed people to Bcc, as ⌘K → Move to Bcc asks. */
  bccRequest: number
  onExposed?: (exposed: boolean) => void
}

/**
 * Warns once per draft when more than ten members of a contact group are in To and Cc (they'd see each other's
 * addresses), until they are moved to Bcc or left. Group addresses never count; their members' addresses stay on the server.
 */
export function useGroupExposure({ draft, setDraft, showCopies, bccRequest, onExposed }: Scope) {
  const [contactGroups, setContactGroups] = useState<ContactGroup[]>([])
  useEffect(() => void loadGroups().then(setContactGroups), [])
  const [exposureSettled, setExposureSettled] = useState(false)
  const exposed = useMemo(() => {
    if (exposureSettled || !contactGroups.length) return undefined
    const open = new Set([draft.to, draft.cc ?? ''].flatMap(recipients).map(addressIn))
    let most: { group: ContactGroup; addresses: Set<string> } | undefined
    for (const group of contactGroups) {
      const addresses = new Set(group.members.map((m) => m.address.toLowerCase()).filter((a) => open.has(a)))
      if (addresses.size > EXPOSED && addresses.size > (most?.addresses.size ?? 0)) most = { group, addresses }
    }
    return most
  }, [draft.to, draft.cc, contactGroups, exposureSettled])
  useEffect(() => onExposed?.(Boolean(exposed)), [Boolean(exposed)])
  useEffect(() => () => onExposed?.(false), [])

  /** Moves the exposed contact group members from To and Cc to Bcc. */
  function moveToBcc() {
    if (!exposed) return
    const kept = (line = '') => recipients(line).filter((r) => !exposed.addresses.has(addressIn(r)))
    const moved = [draft.to, draft.cc ?? ''].flatMap(recipients).filter((r) => exposed.addresses.has(addressIn(r)))
    setDraft((d) => ({ ...d, to: kept(d.to).join(', '), cc: kept(d.cc).join(', '), bcc: [...recipients(d.bcc ?? ''), ...moved].join(', ') }))
    showCopies()
    setExposureSettled(true)
  }

  useEffect(() => {
    if (bccRequest) moveToBcc()
  }, [bccRequest])

  return { exposed, moveToBcc, setExposureSettled }
}
