import { ArrowLeft } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { t } from '../i18n'

/** Whether the options are too many or too long for a button row, so a select is used instead. */
const asMenu = (options: [unknown, string][]) => options.length > 5 || options.reduce((n, [, text]) => n + text.length, 0) > 44

/** One of a few values beside its label: a button row, or a select when `asMenu` says the row would be too much. */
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

/** Like Choice, but each option is a picture with its name below, in a row under the label. */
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

/** On/off switch beside its label; `note` is extra text just before it (e.g. whether a language is installed). */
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

/**
 * A group of Settings: its title, with an optional action at its right (such as stop showing), above a card of
 * `children`, a line each, and `hint` under the card about the group as a whole. A Hint inside the card belongs to the
 * line above it. Every section is made of these.
 */
export function Group({ title, action, busy, hint, children }: { title?: ReactNode; action?: ReactNode; busy?: boolean; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="setting-group" aria-busy={busy || undefined}>
      {(title || action) && (
        <h3>
          {title}
          {action}
        </h3>
      )}
      <div className="settings-card">{children}</div>
      {hint && <Hint>{hint}</Hint>}
    </section>
  )
}

/** Back button on a Settings sub-page (e.g. an account's page, Export mail). */
export const Back = ({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) => (
  <button type="button" className="back" disabled={disabled} onClick={onClick}>
    <ArrowLeft size={16} /> {t('Back')}
  </button>
)
