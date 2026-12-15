import { readData, writeData } from '../files.ts'
import { listAccounts, type Account } from '../accounts/accounts.ts'
import { settings } from '../settings.ts'
import * as cached from '../mail/cacheReading.ts'
import * as log from '../log.ts'
import * as scheduler from '../scheduler.ts'
import { helper } from './helper.ts'
import { during } from '../stalls.ts'
import { messageLink } from './dispatchLinks.ts'
import { keptSince } from '../mail/mailKeptSince.ts'
import { t } from '../text/words.ts'
import { MINUTE_MS, SECOND_MS } from '../text/dates.ts'

type Item = { id: string; domain: string; subject: string; from: { name: string; address: string }; to: string[]; date: string; text: string }

const TIMEOUT = MINUTE_MS
const MOST = 20_000
const BATCH = 500

const spotlight = helper(
  'dispatch-spotlight',
  'DISPATCH_SPOTLIGHT_HELPER',
  () => ({
    unreachable: (error) => t('Couldn’t reach Spotlight: {error}', { error }),
    slow: t('Spotlight took too long to answer.'),
    silent: t('Spotlight gave no answer.'),  }),
  TIMEOUT,
)

export const available = spotlight.available

const on = () => settings().spotlight && available()

const run = spotlight.run

const indexed = () => new Map<string, unknown>(Object.entries(readData('spotlight.json', {})))

const save = (state: Map<string, unknown>) => writeData('spotlight.json', Object.fromEntries(state))

function itemsOf(accounts: Account[]) {
  const byId = new Map(accounts.map((account) => [account.id, account]))
  const skip = accounts.flatMap((account) => cached.leftOut(account.id).map((path) => ({ account: account.id, path })))
  const items: Map<string, Item> = new Map()
  for (const message of cached.forSpotlight(keptSince(), skip, MOST)) {
    const account = byId.get(message.accountId)
    if (!account || !message.messageId) continue
    const id = messageLink(message.messageId, account.email)
    const from = { name: message.from?.name ?? '', address: message.from?.address ?? '' }
    items.set(id, { id, domain: account.id, subject: message.subject, from, to: (message.to ?? []).map((recipient: { address: string }) => recipient.address).filter(Boolean), date: new Date(message.date).toISOString(), text: message.text ?? '' })
  }
  return items
}

const signature = (item: Item) => `${item.date} ${item.subject.length} ${item.text.length}`

const chunks = <T>(list: T[]) => Array.from({ length: Math.ceil(list.length / BATCH) }, (_, i) => list.slice(i * BATCH, (i + 1) * BATCH))

async function step() {
  const state = indexed()
  if (!on()) {
    if (!state.size) return { added: 0, removed: 0 }
    if (available()) await run('clear')
    save(new Map())
    return { added: 0, removed: state.size }
  }
  const wanted = itemsOf(listAccounts())
  const gone = [...state.keys()].filter((id) => !wanted.has(id))
  const changed = [...wanted.values()].filter((item) => state.get(item.id) !== signature(item))
  for (const ids of chunks(gone)) {
    await run('remove', { ids })
    ids.forEach((id) => state.delete(id))
    save(state)
  }
  for (const items of chunks(changed)) {
    await run('index', { items })
    items.forEach((item) => state.set(item.id, signature(item)))
    save(state)
  }
  if (gone.length || changed.length) log.info('spotlight: brought in step', { added: changed.length, removed: gone.length })
  return { added: changed.length, removed: gone.length }
}

export const update = scheduler.oneAtATime(() => during('spotlight', () => step().catch((error) => (log.warn('spotlight: could not update', { error }), null))))

let waiting: scheduler.Loop | undefined

export function soon(wait = 20 * SECOND_MS) {
  if (!on() && !indexed().size) return
  waiting?.stop()
  waiting = scheduler.after(wait, update)
}

export async function clear() {
  waiting?.stop()
  if (indexed().size && available()) await run('clear').catch((error) => log.warn('spotlight: could not clear', { error }))
  save(new Map())
}
