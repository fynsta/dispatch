import { call, itemOf } from '../api'
import { named } from '../components/Palette'
import { t, tn } from '../i18n'
import { folderName, NO_FOLDERS } from '../mail/folders'
import { feedsCannot, type ThreadFacts } from '../mail/threadFacts'
import { many, type Thread } from '../mail/threads'
import type { Folder, FolderPlace, Moves } from '../../../server/api/mail.ts'
import { takesMail, takesMailFromElsewhere } from '../../../server/mail/foldernames.ts'
import { sameName } from '../../../server/text/fold.ts'
import { useData } from './data'
import { folderRefuses } from './folders'
import { useScreen } from './screen'
import type { AsksFirst, Move } from './useTriage'
import { useUndoably } from './useUndoably'

export type Place = { accountId: string; folder: Folder }

export const mailIn = (list: Thread[]) => ({ items: list.flatMap((t) => t.messages).map(itemOf), conversations: list.map((t) => t.conversation()) })

const to = ({ accountId, folder }: Place): FolderPlace => ({ accountId, path: folder.path })

export function useFiling({ facts, asksFirst, move, sayReadOnly, labelAs, sayLeft }: { facts: ThreadFacts; asksFirst: AsksFirst; move: Move; sayReadOnly: (list: Thread[]) => void; labelAs: (list: Thread[], name: string) => void; sayLeft: (moves: Moves) => void }) {
  const { accounts, folders, makeFolder, nameOf, notify } = useData()
  const { setOverlay } = useScreen()
  const sendUndoably = useUndoably()
  const { mayMove, labelsOf, placeNameFor } = facts

  const isWithin = (list: Thread[], accountId: string) => list.every((t) => t.accountId === accountId)

  const takes = (list: Thread[], { accountId, folder }: Place) =>
    (isWithin(list, accountId) ? takesMail : takesMailFromElsewhere)(folder) && !list.some((t) => t.accountId === accountId && t.folder === folder.path)

  const fileInto = (list: Thread[], place: Place) =>
    move(list, to(place), tn(list.length, 'Moved to {folder}', '{n} moved to {folder}', { folder: placeNameFor(list, to(place)) }))

  function copyInto(list: Thread[], place: Place) {
    const folder = placeNameFor(list, to(place))
    if (asksFirst(list, tn(list.length, 'Copy {n} conversation to {folder}?', 'Copy {n} conversations to {folder}?', { n: many(list), folder }), t('Copy'), () => copyInto(list, place))) return
    const request = call('POST /api/copy', { ...mailIn(list), to: to(place) })
    request.then(sayLeft, () => {})
    sendUndoably(request, tn(list.length, 'Copied to {folder}', '{n} copied to {folder}', { folder }), async () => call('POST /api/restore', { moves: (await request).undo }))
  }

  // Gmail keeps a message once, whatever labels it has: a copy in another label would be the original.
  function besidesMoving(list: Thread[], place: Place) {
    if (labelsOf(place.accountId) !== 'folders' || !list.some((t) => t.accountId === place.accountId)) return takesMailFromElsewhere(place.folder) ? { label: t('Copy'), run: () => copyInto(list, place) } : undefined
    return isWithin(list, place.accountId) && !place.folder.role ? { label: t('Label'), run: () => labelAs(list, place.folder.path) } : undefined
  }

  function chooseFolder(list: Thread[]) {
    if (!list.length || feedsCannot(list, t('Feed items can’t be moved to a folder.'), notify)) return
    if (!mayMove(list)) return sayReadOnly(list)
    const own = [...new Set(list.map((t) => t.accountId))]
    const places = [...new Set([...own, ...accounts!.map((a) => a.id)])].flatMap((accountId) => (folders[accountId] ?? NO_FOLDERS).all.map((folder) => ({ accountId, folder })))
    const commands = places
      .filter((place) => takes(list, place))
      .map((place) => ({
        id: `${place.accountId} ${place.folder.path}`,
        label: folderName(place.folder),
        group: nameOf(place.accountId),
        run: () => fileInto(list, place),
        other: besidesMoving(list, place),
      }))
    setOverlay({ name: 'palette', commands, placeholder: t('Move to folder…'), typed: own.length === 1 ? (name) => newFolderFor(list, own[0], name) : undefined })
  }

  function newFolderFor(list: Thread[], accountId: string, name: string) {
    const known = (folders[accountId] ?? NO_FOLDERS).all
    if (known.some((f) => [f.name, f.path, folderName(f)].some((n) => sameName(n, name)))) return null
    const refused = folderRefuses(accounts!.find((a) => a.id === accountId)!, known, name, null)
    return refused ?? { id: 'new-folder', ...named('New folder {name}', { name }), group: nameOf(accountId), run: () => fileIntoNew(list, accountId, name) }
  }

  async function fileIntoNew(list: Thread[], accountId: string, name: string) {
    try {
      const { path } = await makeFolder(accountId, name)
      move(list, { accountId, path }, tn(list.length, 'Moved to the new folder {name}', '{n} moved to the new folder {name}', { name }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  return { takes, fileInto, besidesMoving, chooseFolder }
}
