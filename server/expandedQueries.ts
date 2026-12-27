import { contactGroups } from './contacts/groups.ts'
import { vipGroup, withGroups, withTasks } from './query.ts'
import { isOn, settings } from './settings.ts'
import { mailWithTasks } from './tasks/reading.ts'
import type { SavedSearch } from './api/settings.ts'

export const withTaskMail = async (query: string) =>
  withGroups(withTasks(query, isOn('tasks') ? mailWithTasks() : []), [...(await contactGroups().catch(() => [])), vipGroup(settings().notifications.vips)])

export const withSplitMail = (searches: SavedSearch[]) =>
  Promise.all(searches.map(async (search) => (search.split && search.query ? { ...search, query: await withTaskMail(search.query) } : search)))
