import { useState } from 'react'
import { notifyWindow } from './app/toast'
import { t } from './i18n'

export const toClipboard = (text: string, said?: string): Promise<boolean> =>
  (navigator.clipboard?.writeText(text) ?? Promise.reject()).then(
    () => (said && notifyWindow(said), true),
    () => (notifyWindow(t('Couldn’t copy. Click in the window and try again.')), false),
  )

export function useCopied(of?: unknown) {
  const [copiedOf, setCopiedOf] = useState<{ of: unknown } | null>(null)
  const copy = (text: string) => toClipboard(text).then((done) => void (done && setCopiedOf({ of })))
  return { copied: copiedOf !== null && copiedOf.of === of, copy }
}
