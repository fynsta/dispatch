import { useState } from 'react'
import { notifyWindow } from './app/toast'
import { t } from './i18n'

/** Puts `text` on the clipboard, saying so in the toast when it can't; resolves to whether that worked. */
export const toClipboard = (text: string): Promise<boolean> =>
  (navigator.clipboard?.writeText(text) ?? Promise.reject()).then(
    () => true,
    () => (notifyWindow(t('Couldn’t copy. Click in the window and try again.')), false),
  )

/** A Copy button's state: `copy` puts text on the clipboard, and `copied` says it did until `of`, what it copies, changes. */
export function useCopied(of?: unknown) {
  const [copiedOf, setCopiedOf] = useState<{ of: unknown } | null>(null)
  const copy = (text: string) => toClipboard(text).then((done) => void (done && setCopiedOf({ of })))
  return { copied: copiedOf !== null && copiedOf.of === of, copy }
}
