import { useState } from 'react'
import { SelectionTranslation, type Translating } from '../ai/Translation'
import { toClipboard } from '../clipboard'
import { useContextMenu } from '../components/ContextMenu'
import { t } from '../i18n'
import { LinkTip } from './LinkTip'
import type { Props } from './Reader'
import { linkCommands } from './reading'
import type { Summary } from '../../../server/api/mail.ts'

export function useBodyMenus({
  summary,
  translating,
  askFirst,
  onShowImage,
  onOpenLink,
  onOpenAs,
  opensBehind,
}: {
  summary: Summary
  translating: Translating
  askFirst: (url: string, onOpen: () => void) => boolean
  onShowImage: (src: string) => void
} & Pick<Props, 'onOpenLink' | 'onOpenAs' | 'opensBehind'>) {
  const { open: openMenu, openAt, menu } = useContextMenu({ withKeys: true })
  const [hovered, setHovered] = useState<{ url: string; x: number; y: number; note?: boolean } | null>(null)
  const [toTranslate, setToTranslate] = useState<{ text: string; x: number; y: number } | null>(null)

  const linkItems = (url: string) => linkCommands(url, onOpenLink, onOpenAs, opensBehind, (open) => askFirst(url, open))

  function onSelection(text: string, x: number, y: number) {
    const group = t('Selection')
    openAt({ x, y }, [
      { id: 'selection-copy', label: t('Copy'), group, run: () => void toClipboard(text) },
      ...(translating.translates() ? [{ id: 'selection-translate', label: t('Translate'), group, run: () => setToTranslate({ text, x, y }) }] : []),
    ])
  }

  function onImage(src: string, x: number, y: number, link?: string) {
    const group = t('Image')
    openAt({ x, y }, [
      { id: 'image-show', label: t('Show image'), group, run: () => onShowImage(src) },
      { id: 'image-copy', label: t('Copy image address'), group, run: () => void toClipboard(src) },
      ...(link ? linkItems(link) : []),
    ])
  }

  return {
    openMenu,
    onLink: (url: string, x: number, y: number) => openAt({ x, y }, linkItems(url)),
    onSelection,
    onImage,
    onHover: (url: string | null, x = 0, y = 0, note = false) => setHovered(url && (note || /^https?:/i.test(url)) ? { url, x, y, note } : null),
    menus: (
      <>
        {menu}
        {hovered && <LinkTip {...hovered} previews={Boolean(summary.feed)} />}
        {toTranslate && <SelectionTranslation accountId={summary.accountId} {...toTranslate} by={translating.by} onClose={() => setToTranslate(null)} />}
      </>
    ),
  }
}
