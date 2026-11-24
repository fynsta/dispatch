import { useCalled } from '../useCalled'
import type { DirectoryPerson } from '../../../server/api/people.js'

export function useDirectory(term: string | null, then: (people: DirectoryPerson[]) => void) {
  useCalled('GET /api/directory', term ? [{ q: term }] : null, [term], then, { delay: 250, failed: () => then([]) })
}
