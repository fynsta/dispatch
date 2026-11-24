import { call, itemOf } from '../api'
import { t, tn } from '../i18n'
import { useData } from './data'
import { useList } from './listing'
import { useScreen } from './screen'
import { everything } from '../mail/everything'
import type { Moved } from '../../../server/api/mail.js'

export function useBlocking({ listAgain }: { listAgain: () => void }) {
  const { openThread, setMessages, close, latestLoad } = useList()
  const { refreshSettings, notify } = useData()
  const { remember } = useScreen()

  const dropMail = (ids: Set<string>) => {
    setMessages((ms) => ms.filter((m) => !ids.has(m.id)))
    if (openThread?.messages.some((m) => ids.has(m.id))) close()
  }

  const refreshBlocked = () => refreshSettings('blocked')

  const allMailFrom = async (address: string) => (await everything({ q: `from:${address}` })).filter((m) => m.from.address?.toLowerCase() === address)

  async function blockPerson(address: string, name: string) {
    try {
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
      listAgain()
      notify(gone.length ? tn(gone.length, 'Blocked {name}; {n} message moved to Spam', 'Blocked {name}; {n} messages moved to Spam', { name }) : t('Blocked {name}', { name }), true)
    } catch (e) {
      notify((e as Error).message)
    }
  }

  const unblock = async (address: string) => (await call('POST /api/unblock', { address }), await refreshBlocked())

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
