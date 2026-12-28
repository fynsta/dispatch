import { useState, type RefObject } from 'react'
import { snippetName } from '../../../server/mail/snippetnames.ts'
import { t } from '../i18n'
import type { RichText } from './editor/richText'
import { signatureOf, swapSignature } from './signatures'
import type { Draft } from '../../../server/api/compose.ts'

type Scope = {
  draft: Draft
  signatures: Record<string, string>
  onSaveTemplate: ((name: string, draft: Draft) => Promise<void>) | undefined
  body: RefObject<RichText | null>
  setError: (error: string) => void
  setStatus: (status: string) => void
}

export function useTemplateSaving({ draft, signatures, onSaveTemplate, body, setError, setStatus }: Scope) {
  const [name, setName] = useState<string | null>(null)

  const openNaming = () => setName('')

  function closeNaming() {
    setName(null)
    body.current?.focus()
  }

  async function save() {
    if (!onSaveTemplate || !name?.trim()) return
    closeNaming()
    const { quote, inReplyTo, references, forwarding, forward, saved, remind, ...rest } = draft
    try {
      await onSaveTemplate(name, { ...rest, text: swapSignature(draft.text, signatureOf(signatures, draft.accountId, draft.from), undefined).trimEnd() })
      setStatus(t('Saved as the template ;{name}', { name: snippetName(name) }))
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return { name, setName, openNaming, closeNaming, save }
}
