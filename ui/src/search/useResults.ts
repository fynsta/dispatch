import { useLayoutEffect, useMemo } from 'react'
import { mailEntry } from '../list/entries'
import { foundEntries, inScope, SCOPES, type SearchFound } from './results'
import type { Listing } from '../app/listing'
import { useView } from '../app/view'
import type { SearchScope } from '../../../server/api/settings.js'

export function useResults({ list, found, search }: { list: Listing; found: SearchFound; search: string }) {
  const { scope, setScope } = useView()
  const { setFound, threads, selected } = list
  useLayoutEffect(() => void setFound(search ? found : null), [setFound, search, found])
  const all = useMemo(() => (search ? [...threads.map(mailEntry), ...foundEntries(found)] : []), [threads, found, search])
  const counts = Object.fromEntries(SCOPES.map((s) => [s, all.filter((e) => inScope(s, e.kind)).length])) as Record<SearchScope, number>
  return {
    scope,
    setScope,
    counts,
    mailShown: inScope(scope, 'mail'),
    previewed: selected && selected.kind !== 'mail' ? selected : null,
  }
}
