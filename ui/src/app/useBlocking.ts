import { call, itemOf } from '../api'
import { t, tn } from '../i18n'
import { useData } from './data'
import { useList } from './listing'
import { useScreen } from './screen'
import { everything } from '../mail/everything'
import type { Moved } from '../../../server/api/mail.js'

/** Blocking someone and unblocking them; `listAgain` lists People anew, where a blocked person is listed apart. */
export function useBlocking({ listAgain }: { listAgain: () => void }) {
  const { openThread, setMessages, close, latestLoad } = useList()
  const { refreshSettings, notify } = useData()
  const { remember } = useScreen()

  /** Removes messages from the list and closes the reader if the open conversation contains any. */
  const dropMail = (ids: Set<string>) => {
    setMessages((ms) => ms.filter((m) => !ids.has(m.id)))
    if (openThread?.messages.some((m) => ids.has(m.id))) close()
  }

  const refreshBlocked = () => refreshSettings('blocked')

  const allMailFrom = async (address: string) => (await everything({ q: `from:${address}` })).filter((m) => m.from.address?.toLowerCase() === address)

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
          await unblock(address)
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

  const unblock = async (address: string) => (await call('POST /api/unblock', { address }), await refreshBlocked())

  /** Unblocks someone; Z blocks them again, leaving their mail where it is now. */
  async function unblockPerson(address: string, name = address) {
    try {
      await unblock(address)
      remember({ run: async () => (await call('POST /api/block', { address }), await refreshBlocked(), listAgain(), notify(t('Blocked {name}', { name }))) })
      notify(t('{name} is no longer blocked', { name }), true)
    } catch (e) {
      notify((e as Error).message)
    }
  }

  return { blockPerson, unblockPerson, refreshBlocked }
}
