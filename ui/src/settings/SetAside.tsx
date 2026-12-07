import { ChevronRight } from 'lucide-react'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Back } from '../components/Controls'
import { TextBox } from '../components/TextBox'
import { t } from '../i18n'
import { hasWords } from '../../../server/text/fold.ts'

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export const SubpageSlot = createContext<{ slot: HTMLElement | null; setCovered: (covered: boolean) => void }>({ slot: null, setCovered: () => {} })

function Subpage({ title, onBack, children }: { title: string; onBack: () => void; children: ReactNode }) {
  const { slot, setCovered } = useContext(SubpageSlot)
  useEffect(() => {
    setCovered(true)
    slot?.closest('.settings-body')?.scrollTo?.({ top: 0 })
    return () => setCovered(false)
  }, [slot])
  if (!slot) return null
  return createPortal(
    <>
      <Back onClick={onBack} />
      <h2>{title}</h2>
      {children}
    </>,
    slot,
  )
}

export function SetAside({ label, items, undo, onUndo }: { label: string; items: [string, string][]; undo: string; onUndo: (key: string) => void }) {
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState('')
  if (!items.length) return null
  const shown = items.filter(([, name]) => hasWords(name, filter)).sort(([, a], [, b]) => byName.compare(a, b))
  return (
    <>
      <button type="button" className="setting-link" onClick={() => setOpen(true)}>
        <span>{label}</span>
        <span className="muted">{items.length}</span>
        <ChevronRight size={16} className="muted" />
      </button>
      {open && (
        <Subpage title={label} onBack={() => (setOpen(false), setFilter(''))}>
          {items.length > 8 && (
            <TextBox type="search" className="set-aside-filter" autoFocus value={filter} placeholder={t('Filter')} aria-label={t('Filter')} onChange={(e) => setFilter(e.target.value)} />
          )}
          <ul className="set-aside">
            {shown.map(([key, name]) => (
              <li key={key}>
                <span>{name}</span>
                <button className="ghost small" onClick={() => onUndo(key)}>
                  {undo}
                </button>
              </li>
            ))}
          </ul>
        </Subpage>
      )}
    </>
  )
}
