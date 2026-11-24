import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { clock } from '../times'
import { read } from '../typedTimes'
import { stepOf, stepped } from '../listKeys'
import { minutesOfWall } from '../../../server/text/dates.ts'

const STEP = 15
const TIMES = Array.from({ length: (24 * 60) / STEP }, (_, i) => `${String(Math.floor((i * STEP) / 60)).padStart(2, '0')}:${String((i * STEP) % 60).padStart(2, '0')}`)
const shownAs = (time: string) => clock(new Date(`2000-01-01T${time}:00`))

/** Parses typed text ("14:30", "2pm", "14 Uhr") to 'HH:MM'; null when it isn't a time. */
function typed(text: string) {
  const got = read(text, new Date(2000, 0, 1), { past: true })
  if (!got?.timed) return null
  return `${String(got.at.getHours()).padStart(2, '0')}:${String(got.at.getMinutes()).padStart(2, '0')}`
}

/** Time of day ('HH:MM'), typed or picked from a list in quarter-hour steps. */
export function TimePicker({ label, value, onChange }: { label: string; value: string; onChange: (time: string) => void }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState(shownAs(value))
  const [at, setAt] = useState(0)
  // Until an arrow moves off the row the list opened on, that row only marks the current time and Enter doesn't pick it.
  const [moved, setMoved] = useState(false)
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => setText(shownAs(value)), [value])
  useLayoutEffect(() => {
    const item = list.current?.children[at] as HTMLElement | undefined
    if (open && item) list.current!.scrollTop = item.offsetTop - (list.current!.clientHeight - item.offsetHeight) / 2
  }, [open])
  useEffect(() => {
    if (open) list.current?.children[at]?.scrollIntoView?.({ block: 'nearest' })
  }, [at])

  function show() {
    setAt(Math.min(TIMES.length - 1, Math.floor(minutesOfWall(value) / STEP)))
    setMoved(false)
    setOpen(true)
  }
  function commit(time: string | null) {
    setOpen(false)
    if (time && time !== value) onChange(time)
    else setText(shownAs(value))
  }

  function onKeyDown(e: KeyboardEvent) {
    const by = stepOf(e)
    if (by) {
      if (!open) show()
      else (setAt((i) => stepped(i, by, TIMES.length)), setMoved(true))
    } else if (e.key === 'Enter' && open) commit(text !== shownAs(value) ? typed(text) : moved ? TIMES[at] : null)
    else if (e.key === 'Escape' && open) (setOpen(false), setText(shownAs(value)))
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <span className="time-picker">
      <input
        className="time-picker-value"
        aria-label={label}
        role="combobox"
        aria-expanded={open}
        data-value={value}
        value={text}
        onFocus={show}
        onClick={() => !open && show()}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => open && commit(typed(text))}
        onKeyDown={onKeyDown}
      />
      {open && (
        <ul className="time-picker-list" role="listbox" aria-label={label} ref={list}>
          {TIMES.map((time, i) => (
            <li key={time} role="option" aria-selected={time === value} className={i === at ? 'time-picker-at' : undefined} onMouseDown={(e) => (e.preventDefault(), commit(time))}>
              {shownAs(time)}
            </li>
          ))}
        </ul>
      )}
    </span>
  )
}
