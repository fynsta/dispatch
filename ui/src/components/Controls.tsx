import { ArrowLeft } from 'lucide-react'
import { useId, useRef, type CSSProperties, type ReactNode } from 'react'
import { t } from '../i18n'
import { Select } from './Select'
import { useMeasured } from '../useMeasured'

const asMenu = (options: [unknown, string][]) => options.length > 5 || options.reduce((n, [, text]) => n + text.length, 0) > 44

type Choosing<T> = { value: T; options: [T, string][]; onChange: (value: T) => void }

function Labelled({ label, className = 'stacked', children }: { label: string; className?: string; children: (labelId: string) => ReactNode }) {
  const id = useId()
  return (
    <div className={className}>
      <span id={id}>{label}</span>
      {children(id)}
    </div>
  )
}

export function Choice<T extends string | number>({ label, value, options, onChange }: Choosing<T> & { label: string }) {
  return (
    <Labelled label={label} className="stacked inline">
      {(id) =>
        asMenu(options) ? (
          <Select aria-labelledby={id} value={options.findIndex(([option]) => option === value)} onChange={(e) => onChange(options[Number(e.target.value)][0])}>
            {options.map(([option, text], i) => (
              <option key={option} value={i}>
                {text}
              </option>
            ))}
          </Select>
        ) : (
          <ChoiceButtons labelledBy={id} value={value} options={options} onChange={onChange} />
        )
      }
    </Labelled>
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
  return (
    <Labelled label={label}>
      {(id) => (
        <div className="choice" role="group" aria-labelledby={id}>
          {options.map(([option, text]) => (
            <button key={option} type="button" role="checkbox" aria-checked={checked.includes(option)} data-label={text} onClick={() => onToggle(option)}>
              {text}
            </button>
          ))}
        </div>
      )}
    </Labelled>
  )
}

type Picking<T> = { label: string; value: T; options: [T, string, ReactNode][]; onChange: (value: T) => void }

function RadioChoice<T extends string | number>({ label, value, options, onChange, className, style }: Omit<Picking<T>, 'options'> & { options: [T, ReactNode, string?][]; className: string; style?: CSSProperties }) {
  return (
    <Labelled label={label}>
      {(id) => (
        <div className={className} role="radiogroup" aria-labelledby={id} style={style}>
          {options.map(([option, content, name]) => (
            <button key={option} type="button" role="radio" aria-checked={option === value} aria-label={name} title={name} onClick={() => onChange(option)}>
              {content}
            </button>
          ))}
        </div>
      )}
    </Labelled>
  )
}

export const PictureChoice = <T extends string>({ options, ...rest }: Picking<T>) => (
  <RadioChoice
    {...rest}
    className="pictures"
    options={options.map(([option, text, picture]) => [
      option,
      <>
        {picture}
        <span>{text}</span>
      </>,
    ])}
  />
)

export const IconChoice = <T extends string | number>({ options, className, ...rest }: Picking<T> & { className: string; style?: CSSProperties }) => (
  <RadioChoice {...rest} className={`icon-choice ${className}`} options={options.map(([option, name, icon]) => [option, icon, name])} />
)

export function Switch({ label, note, checked, disabled, onChange }: { label: string; note?: ReactNode; checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className={disabled ? 'switch disabled' : 'switch'}>
      <span>{label}</span>
      {note && <span className="switch-note muted small">{note}</span>}
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  )
}

export const UnlabelledSwitch = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) => (
  <span className="switch">
    <input type="checkbox" role="switch" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)} />
  </span>
)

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
