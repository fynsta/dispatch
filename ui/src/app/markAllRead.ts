import { call } from '../api'
import { t } from '../i18n'
import { named, type Command } from '../components/Palette'
import type { Shared } from './screen'
import { failed } from '../toast'

export type Place = { accountId: string; folder?: string }

type Marking = { places: Place[]; name: string; told: (n: number) => string; after: () => void }

export async function markAllRead({ notify, remember }: Pick<Shared, 'notify' | 'remember'>, { places, name, told, after }: Marking) {
  const marked = await Promise.all(places.map((place) => call('POST /api/read-all', place))).catch(failed(notify))
  if (!marked) return
  const items = marked.flatMap((m) => m.items)
  if (!items.length) return notify(t('Nothing unread in {name}', { name }))
  after()
  remember({ run: () => call('POST /api/flag', { items, flag: 'seen', value: false }).then(() => (after(), notify(t('Undone'))), failed(notify)) })
  notify(told(items.length), true)
}

export const markReadCommand = (place: string, group: string, run: () => void): Command => ({ id: 'read-all', ...named('Mark all read in {place}', { place }), group, run })
