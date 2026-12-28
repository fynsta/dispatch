import type * as React from 'react'
import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { COMPOSING } from '../../../server/keys.ts'
import { t } from '../i18n'
import { RECIPIENT_FIELDS, type RecipientField } from './recipients'
import type { Draft } from '../../../server/api/compose.ts'

type Scope = {
  draft: Draft
  setDraft: React.Dispatch<React.SetStateAction<Draft>>
}

export function useRecipientFields({ draft, setDraft }: Scope) {
  const shownAs = {
    to: { label: t('To'), keys: '', input: useRef<HTMLInputElement>(null) },
    cc: { label: t('Cc'), keys: COMPOSING.cc, input: useRef<HTMLInputElement>(null) },
    bcc: { label: t('Bcc'), keys: COMPOSING.bcc, input: useRef<HTMLInputElement>(null) },
  }
  const [open, setOpen] = useState<RecipientField[]>(['to'])
  const filled = RECIPIENT_FIELDS.filter((field) => draft[field] && !open.includes(field))
  if (filled.length) setOpen([...open, ...filled])

  const fields = RECIPIENT_FIELDS.map((field) => ({
    field,
    ...shownAs[field],
    isOpen: open.includes(field),
    value: draft[field],
    onChange: (value: string) => setDraft((d) => ({ ...d, [field]: value })),
  }))

  function goTo(field: RecipientField) {
    if (!open.includes(field)) flushSync(() => setOpen([...open, field]))
    shownAs[field].input.current?.focus()
  }

  return { fields, goTo }
}
