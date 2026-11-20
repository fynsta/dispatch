import { notifyWindow } from './app/toast'
import { t } from './i18n'

/** Puts `text` on the clipboard, saying so in the toast when it can't; resolves to whether that worked. */
export const toClipboard = (text: string): Promise<boolean> =>
  (navigator.clipboard?.writeText(text) ?? Promise.reject()).then(
    () => true,
    () => (notifyWindow(t('Couldn’t copy. Click in the window and try again.')), false),
  )
