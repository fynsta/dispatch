import { t } from '../i18n'
import { useData } from './data'
import { useList } from './listing'
import { useScreen, type Undo } from './screen'

export function useUndoably() {
  const { notify } = useData()
  const { remember, forget } = useScreen()
  const { settled } = useList()
  return async function sendUndoably(request: Promise<unknown>, done: string, undoWith: () => Promise<unknown>) {
    const undo: Undo = { run: async () => (await request, await undoWith(), notify(t('Undone'))) }
    remember(undo)
    notify(done, true)
    if (!(await settled(request))) forget(undo)
  }
}
