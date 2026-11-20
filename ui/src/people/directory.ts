import { useCalled } from '../useCalled'
import type { DirectoryPerson } from '../../../server/api/people.js'

/** Whom the company directories have for `term`, once typing pauses; none where there are no directories, or it fails. */
export function useDirectory(term: string | null, then: (people: DirectoryPerson[]) => void) {
  useCalled('GET /api/directory', term ? [{ q: term }] : null, [term], then, { delay: 250, failed: () => then([]) })
}
