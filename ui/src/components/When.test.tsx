import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { describe as describeTime, type Choice } from '../times'
import { When } from './When'

// Wednesday 21 October 2026, 10:15.
const now = new Date(2026, 9, 21, 10, 15)
const choices: Choice[] = [
  { label: 'Tomorrow', at: new Date(2026, 9, 22, 8) },
  { label: 'Next week', at: new Date(2026, 9, 26, 8) },
]

function setup() {
  const log: string[] = []
  const onPick = vi.fn((at: Date) => log.push(`pick ${at.toISOString()}`))
  const onClose = vi.fn(() => log.push('close'))
  const view = render(<When title="Snooze until" choices={choices} onPick={onPick} onClose={onClose} />)
  const items = () => [...view.container.querySelectorAll('.palette-item')].map((item) => item.textContent)
  const selected = () => view.container.querySelector('[data-selected]')?.textContent
  return { log, onPick, onClose, view, items, selected, user: userEvent.setup() }
}

beforeEach(() => {
  vi.useFakeTimers({ now, toFake: ['Date'] })
})

describe('When', () => {
  it('lists the choices with the times they stand for', () => {
    const { items } = setup()
    expect(items()).toEqual([`Tomorrow${describeTime(choices[0].at)}`, `Next week${describeTime(choices[1].at)}`])
    expect(screen.getByRole('textbox')).toHaveFocus()
    expect(screen.getByRole('textbox')).toHaveAttribute('placeholder', 'Snooze until… or type “fri 3pm”, “in 2 hours”, “3.11.”')
  })

  it('reads a typed time, lists it first and takes it on Enter', async () => {
    const { items, log, user } = setup()
    await user.keyboard('fri 3pm')
    const friday = new Date(2026, 9, 23, 15)
    expect(items()).toEqual([describeTime(friday)])
    await user.keyboard('{Enter}')
    expect(log).toEqual(['close', `pick ${friday.toISOString()}`])
  })

  it('narrows the choices to those named like the text', async () => {
    const { items, user } = setup()
    await user.keyboard('next')
    expect(items()).toEqual([`Next week${describeTime(choices[1].at)}`])
  })

  it('lists a typed time above the choice of the same name', async () => {
    const { items, user } = setup()
    await user.keyboard('tomorrow')
    expect(items()).toEqual([describeTime(choices[0].at), `Tomorrow${describeTime(choices[0].at)}`])
  })

  it('says when it cannot read the text', async () => {
    const { items, onPick, user } = setup()
    await user.keyboard('whenever{Enter}')
    expect(items()).toEqual(['Not a time Dispatch can read. Try “tomorrow 9am” or “next week”.'])
    expect(onPick).not.toHaveBeenCalled()
  })

  it('says a time it can read has passed, rather than that it can’t read it', async () => {
    const { items, onPick, user } = setup()
    await user.keyboard('today 9:00{Enter}')
    expect(items()).toEqual(['That time has passed.'])
    expect(onPick).not.toHaveBeenCalled()
  })

  it('reads tonight and an hour written with h', async () => {
    const { items, user } = setup()
    await user.keyboard('tonight')
    expect(items()).toEqual([describeTime(new Date(2026, 9, 21, 20))])
    await user.clear(screen.getByRole('textbox'))
    await user.keyboard('fri 19h')
    expect(items()).toEqual([describeTime(new Date(2026, 9, 23, 19))])
  })

  it('moves with the arrows and picks the selected choice', async () => {
    const { log, selected, user } = setup()
    await user.keyboard('{ArrowUp}')
    expect(selected()).toContain('Tomorrow')
    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(selected()).toContain('Next week')
    await user.keyboard('{Enter}')
    expect(log).toEqual(['close', `pick ${choices[1].at.toISOString()}`])
  })

  it('picks a choice clicked', async () => {
    const { onPick, user } = setup()
    await user.click(screen.getByText('Next week'))
    expect(onPick).toHaveBeenCalledWith(choices[1].at)
  })

  it('closes on Escape or a click beside it, picking nothing', async () => {
    const { onClose, onPick, view, user } = setup()
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledOnce()
    fireEvent.mouseDown(view.container.querySelector('.palette')!)
    expect(onClose).toHaveBeenCalledOnce()
    fireEvent.mouseDown(view.container.querySelector('.scrim')!)
    expect(onClose).toHaveBeenCalledTimes(2)
    expect(onPick).not.toHaveBeenCalled()
  })

  it('leaves the keys of an input method’s composition to it, as ↵ taking a candidate', () => {
    const { log } = setup()
    // As Chromium sends them with an input method: isComposing, and keyCode 229 whatever the key (fireEvent sends neither unless told).
    for (const key of ['Enter', 'Escape', 'ArrowDown']) fireEvent.keyDown(screen.getByRole('textbox'), { key, isComposing: true, keyCode: 229 })
    expect(log).toEqual([])
  })
})
