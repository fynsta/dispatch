import { useLayoutEffect, useMemo } from 'react'
import { mailEntry } from '../list/entries'
import { foundEntries, inScope, SCOPES, type SearchFound } from './results'
import type { Listing } from '../app/listing'
import { useView } from '../app/view'
import type { SearchScope } from '../../../server/api/settings.js'

/**
 * The results of a search: Mail's list, which lists what else was `found` among its conversations as entries of its
 * own, and how many of each kind it found for the chips above them.
 */
export function useResults({ list, found, search }: { list: Listing; found: SearchFound; search: string }) {
  const { scope, setScope } = useView()
  const { setFound, threads, selected } = list
  useLayoutEffect(() => setFound(search ? found : null), [setFound, search, found])
  const all = useMemo(() => (search ? [...threads.map(mailEntry), ...foundEntries(found)] : []), [threads, found, search])
  const counts = Object.fromEntries(SCOPES.map((s) => [s, all.filter((e) => inScope(s, e.kind)).length])) as Record<SearchScope, number>
  return {
    scope,
    setScope,
    counts,
    mailShown: inScope(scope, 'mail'),
    /** The event or task selected, or person, which shows beside the list where a conversation would. */
    previewed: selected && selected.kind !== 'mail' ? selected : null,
  }
}
