import type { CSSProperties } from 'react'
import { t } from '../i18n'

export function Label({ name, color, onClick }: { name: string; color?: string; onClick?: () => void }) {
  const style = color ? ({ '--label': color } as CSSProperties) : undefined
  if (!onClick) return <span className="tag label" style={style}>{name}</span>
  return (
    <button className="tag label" style={style} title={t('Show {name}', { name })} onClick={(e) => (e.stopPropagation(), onClick())}>
      {name}
    </button>
  )
}
