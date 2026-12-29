import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { keyName, titled } from '../keys'

export type ActionProps = { icon: ReactNode; label: string; tip?: string; keys?: string } & ButtonHTMLAttributes<HTMLButtonElement>

export function Action({ icon, label, tip = label, keys, className, ...button }: ActionProps) {
  return (
    <button type="button" className={className ? `icon ${className}` : 'icon'} aria-label={label} title={titled(tip, keys && keyName(keys))} {...button}>
      {icon}
    </button>
  )
}
