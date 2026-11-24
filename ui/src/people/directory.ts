import { useCalled } from '../useCalled'
import { correspondent } from './contactList'
import type { DirectoryPerson } from '../../../server/api/people.js'

export const fromDirectory = (p: DirectoryPerson) =>
  correspondent({ address: p.addresses[0], name: p.name, organization: p.organization, title: p.title, saved: false, directory: true })

export function useDirectory(term: string | null, then: (people: DirectoryPerson[]) => void) {
  useCalled('GET /api/directory', term ? [{ q: term }] : null, [term], then, { delay: 250, failed: () => then([]) })
}
