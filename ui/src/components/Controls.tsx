import { ArrowLeft } from 'lucide-react'
import { useId, useRef, type ReactNode } from 'react'
import { t } from '../i18n'
import { useMeasured } from '../useMeasured'

const asMenu = (options: [unknown, string][]) => options.length > 5 || options.reduce((n, [, text]) => n + text.length, 0) > 44

type Choosing<T> = { value: T; options: [T, string][]; onChange: (value: T) => void }

export function Choice<T extends string | number>({ label, value, options, onChange }: Choosing<T> & { label: string }) {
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
        <ChoiceButtons labelledBy={id} value={value} options={options} onChange={onChange} />
      )}
    </div>
  )
}

const placePill = (group: HTMLElement) => {
  const checked = group.querySelector<HTMLElement>('[aria-checked="true"]')
  if (!checked) {
    delete group.dataset.pill
    return
  }
  const box = { left: checked.offsetLeft, top: checked.offsetTop, width: checked.offsetWidth, height: checked.offsetHeight }
  for (const [side, px] of Object.entries(box)) group.style.setProperty(`--pill-${side}`, `${px}px`)
  group.dataset.pill = ''
}

export function ChoiceButtons<T extends string | number>({ label, labelledBy, value, options, onChange }: Choosing<T> & { label?: string; labelledBy?: string }) {
  const group = useRef<HTMLDivElement>(null)
  useMeasured(group, placePill, [value, options])
  return (
    <div ref={group} className="choice choice-slides" role="radiogroup" aria-label={label} aria-labelledby={labelledBy}>
      <span className="choice-pill" />
      {options.map(([option, text]) => (
        <button key={option} type="button" role="radio" aria-checked={option === value} data-label={text} onClick={() => onChange(option)}>
          {text}
        </button>
      ))}
    </div>
  )
}

export function ChoiceToggles<T extends string | number>({ label, checked, options, onToggle }: { label: string; checked: T[]; options: [T, string][]; onToggle: (value: T) => void }) {
  const id = useId()
  return (
    <div className="stacked">
      <span id={id}>{label}</span>
      <div className="choice" role="group" aria-labelledby={id}>
        {options.map(([option, text]) => (
          <button key={option} type="button" role="checkbox" aria-checked={checked.includes(option)} data-label={text} onClick={() => onToggle(option)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  )
}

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

export const CardEmpty = ({ children }: { children: ReactNode }) => <p className="settings-card-empty">{children}</p>

export const Back = ({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) => (
  <button type="button" className="back" disabled={disabled} onClick={onClick}>
    <ArrowLeft size={16} /> {t('Back')}
  </button>
)
