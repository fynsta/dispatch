import { call, itemOf } from '../api'
import { t, tn } from '../i18n'
import { useData } from './data'
import { useList } from './listing'
import { useScreen } from './screen'
import type { Cursor, Moved, Page, Summary } from '../../../server/api/mail.js'

/** Blocking someone and unblocking them; `listAgain` lists People anew, where a blocked person is listed apart. */
export function useBlocking({ listAgain }: { listAgain: () => void }) {
  const { openThread, setMessages, setReading, latestLoad } = useList()
  const { refreshSettings, notify } = useData()
  const { remember } = useScreen()

  /** Removes messages from the list and closes the reader if the open conversation contains any. */
  const dropMail = (ids: Set<string>) => {
    setMessages((ms) => ms.filter((m) => !ids.has(m.id)))
    if (openThread?.messages.some((m) => ids.has(m.id))) setReading(false)
  }

  const refreshBlocked = () => refreshSettings('blocked')

  /** Everything from `address`, on every page of the search, up to 5000 messages. */
  async function allMailFrom(address: string) {
    const found: Summary[] = []
    let at: Cursor | null = null
    do {
      const page: Page = await call('GET /api/messages', { q: `from:${address}`, cursor: at ? JSON.stringify(at) : undefined })
      found.push(...page.messages)
      at = page.cursor
    } while (at && found.length < 5000)
    return found.filter((m) => m.from.address?.toLowerCase() === address)
  }

  /** Blocks someone: a filter in every account sends their future mail to Spam, and their existing mail moves there now. Z undoes both. */
  async function blockPerson(address: string, name: string) {
    try {
      // An account that rejects the filter reports it shortly after through a server notice.
      await call('POST /api/block', { address })
      await refreshBlocked()
      const gone = await allMailFrom(address)
      dropMail(new Set(gone.map((m) => m.id)))
      const moved = gone.length ? call('POST /api/move', { items: gone.map(itemOf), to: 'spam' }) : Promise.resolve({ undo: [] as Moved[] })
      remember({
        run: async () => {
          await unblockPerson(address, false)
          const { undo } = await moved
          if (undo.length) await call('POST /api/restore', { moves: undo })
          latestLoad.current('merge')
          listAgain()
          notify(t('{name} is no longer blocked', { name }))
        },
      })
      await moved
      // Where People lists them depends on their mail, which has only now moved; the server told of the block before.
      listAgain()
      notify(gone.length ? tn(gone.length, 'Blocked {name}; {n} message moved to Spam', 'Blocked {name}; {n} messages moved to Spam', { name }) : t('Blocked {name}', { name }), true)
    } catch (e) {
      notify((e as Error).message)
    }
  }

  async function unblockPerson(address: string, tell = true) {
    try {
      await call('POST /api/unblock', { address })
      await refreshBlocked()
      if (tell) notify(t('{name} is no longer blocked', { name: address }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  return { blockPerson, unblockPerson, refreshBlocked }
}
