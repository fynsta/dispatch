import { ArrowLeft } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { t } from '../i18n'

/** Whether a choice says too much for a row of buttons beside its name, and is a menu instead. */
export const asMenu = (options: [unknown, string][]) => options.length > 5 || options.reduce((n, [, text]) => n + text.length, 0) > 44

/**
 * One of a few values, at the right of its name as a switch is: a row of buttons, or a menu where they would say too much
 * (`asMenu`), such as six times of day.
 */
export function Choice<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (value: T) => void }) {
  const id = useId()
  return (
    <div className="stacked inline">
      <span id={id}>{label}</span>
      {asMenu(options) ? (
        <select aria-labelledby={id} value={options.findIndex(([option]) => option === value)} onChange={(e) => onChange(options[Number(e.target.value)][0])}>
          {options.map(([option, text], i) => (
            <option key={option} value={i}>
              {text}
            </option>
          ))}
        </select>
      ) : (
        <div className="choice" role="radiogroup" aria-labelledby={id}>
          {options.map(([option, text]) => (
            <button key={option} type="button" role="radio" aria-checked={option === value} onClick={() => onChange(option)}>
              {text}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * One of a few values, each shown as a drawing of what it does with its name below, in a row under the setting's name;
 * picked as a choice's buttons are.
 */
export function PictureChoice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string, ReactNode][]; onChange: (value: T) => void }) {
  const id = useId()
  return (
    <div className="stacked pictured">
      <span id={id}>{label}</span>
      <div className="pictures" role="radiogroup" aria-labelledby={id}>
        {options.map(([option, text, picture]) => (
          <button key={option} type="button" role="radio" aria-checked={option === value} onClick={() => onChange(option)}>
            {picture}
            <span>{text}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

/** On or off, at the right of its name; `note` says more just before it, such as whether a language is on this Mac. */
export function Switch({ label, note, checked, disabled, onChange }: { label: string; note?: ReactNode; checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className={disabled ? 'switch disabled' : 'switch'}>
      <span>{label}</span>
      {note && <span className="switch-note muted small">{note}</span>}
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  )
}

export const Hint = ({ children }: { children: ReactNode }) => <p className="muted small hint">{children}</p>

/** Back from a page of Settings to the section it opened from, as Accounts' pages and Export mail have. */
export const Back = ({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) => (
  <button type="button" className="back" disabled={disabled} onClick={onClick}>
    <ArrowLeft size={16} /> {t('Back')}
  </button>
)
