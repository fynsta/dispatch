import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RepeatPicker } from './RepeatPicker'

afterEach(cleanup)

const thursday = new Date(2026, 10, 19)
const options = () => [...document.querySelectorAll('.palette-item')].map((o) => o.querySelector('span')!.textContent)

describe('RepeatPicker', () => {
  it('offers what it does now first, so ↵ keeps it', () => {
    const onPick = vi.fn()
    render(<RepeatPicker title="Standup" start={thursday} rule="FREQ=WEEKLY;BYDAY=TH" onPick={onPick} onClose={() => {}} />)
    expect(options()[0]).toBe('Every week on Thursday')
    expect(options().filter((o) => o === 'Every week on Thursday')).toHaveLength(1)
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
    expect(onPick).not.toHaveBeenCalled()
  })

  it('keeps a rule with an end apart from the usual ones', () => {
    render(<RepeatPicker title="Standup" start={thursday} rule="FREQ=WEEKLY;COUNT=10" onPick={() => {}} onClose={() => {}} />)
    expect(options()[0]).toBe('Every week on Thursday, 10 times')
    expect(options()).toContain('Every week on Thursday')
  })

  it('offers the weekday and the day of the month from the start', () => {
    render(<RepeatPicker title="Standup" start={thursday} rule={null} onPick={() => {}} onClose={() => {}} />)
    expect(options()[0]).toBe('Doesn’t repeat')
    expect(options()).toEqual(expect.arrayContaining(['Every weekday', 'Every month on the third Thursday']))
  })

  it('takes a month-end repeat as kept for the end of short months as every month', () => {
    render(<RepeatPicker title="Rent" start={new Date(2027, 0, 31)} rule="FREQ=MONTHLY;BYMONTHDAY=-1" onPick={() => {}} onClose={() => {}} />)
    expect(options()[0]).toBe('Every month on the 31st')
    expect(options().filter((o) => o === 'Every month on the 31st')).toHaveLength(1)
    expect(options()).not.toContain('Every month on the last day')
  })

  it('reads a typed rule', () => {
    const onPick = vi.fn()
    render(<RepeatPicker title="Standup" start={thursday} rule={null} onPick={onPick} onClose={() => {}} />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '3 days' } })
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
    expect(onPick).toHaveBeenCalledWith('FREQ=DAILY;INTERVAL=3')
  })

  it('reads the weekdays typed, not the start’s', () => {
    render(<RepeatPicker title="Standup" start={thursday} rule={null} onPick={() => {}} onClose={() => {}} />)
    const type = (value: string) => fireEvent.change(screen.getByRole('textbox'), { target: { value } })
    type('every tuesday')
    expect(options()).toEqual(['Every week on Tuesday'])
    type('every mon and wed')
    expect(options()).toEqual(['Every week on Monday and Wednesday'])
    type('every thu')
    expect(options()).toEqual(['Every week on Thursday'])
  })
})
