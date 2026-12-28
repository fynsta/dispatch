import { Link } from 'lucide-react'
import { t } from '../../i18n'

type Props = { href: string; left: number; top: number; onLink: (typed: string) => void; onCancel: () => void; onBlur: () => void }

export function LinkField({ href, left, top, onLink, onCancel, onBlur }: Props) {
  return (
    <form
      className="rich-link"
      style={{ left, top }}
      aria-label={t('Link')}
      onSubmit={(e) => (e.preventDefault(), onLink(new FormData(e.currentTarget).get('href') as string))}
    >
      <Link size={14} />
      <input
        name="href"
        autoFocus
        defaultValue={href}
        placeholder={t('Address, or nothing for no link')}
        aria-label={t('Address')}
        spellCheck={false}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return
          e.preventDefault()
          e.stopPropagation()
          onCancel()
        }}
        onBlur={onBlur}
      />
      <kbd>↵</kbd>
    </form>
  )
}
