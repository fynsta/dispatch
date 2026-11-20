import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { shown, titled } from '../keys'

export type ActionProps = { icon: ReactNode; label: string; tip?: string; keys?: string } & ButtonHTMLAttributes<HTMLButtonElement>

/** An icon-only button named `label`; its tooltip shows `tip` (the label unless given) and its key. */
export function Action({ icon, label, tip = label, keys, className, ...button }: ActionProps) {
  return (
    <button type="button" className={className ? `icon ${className}` : 'icon'} aria-label={label} title={titled(tip, keys && shown(keys))} {...button}>
      {icon}
    </button>
  )
}
