import { fireEvent, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { emit, FakeEvents } from '../../test/fake-backend'
import { go, inbox, press, railItem, reading, sidebarRow, start, subjects, title } from '../../test/app'

function withCalendar() {
  const server = inbox()
  server.calendars = [{ id: 'c1', source: 'a1', name: 'Home', color: '#ff2968', writable: true, hidden: false, error: null, checked: null }]
  return server
}

const back = () => press('[', { metaKey: true })
const ahead = () => press(']', { metaKey: true })
const backButton = () => screen.getByRole('button', { name: /^Go back/ })
const forwardButton = () => screen.getByRole('button', { name: /^Go forward/ })
const inCalendar = () => document.querySelector('.calendar')
const inMonth = () => document.querySelector('.month')

describe('going back and ahead', () => {
  it('steps through folders and the conversation read', async () => {
    await start()
    await waitFor(() => expect(subjects()).toContain('Quarterly numbers'))
    fireEvent.click(sidebarRow(/^Sent/))
    await waitFor(() => expect(subjects()).toEqual(['Re: Lunch on Friday?']))
    press('o')
    await waitFor(() => expect(reading()).not.toBeNull())

    back()
    await waitFor(() => expect(reading()).toBeNull())
    expect(title()).toBe('Sent')
    back()
    await waitFor(() => expect(title()).toBe('Inbox'))
    expect(backButton()).toBeDisabled()

    ahead()
    await waitFor(() => expect(title()).toBe('Sent'))
    fireEvent.click(forwardButton())
    await waitFor(() => expect(reading()).not.toBeNull())
    expect(forwardButton()).toBeDisabled()
  })

  it('keeps each section’s own steps when switched between', async () => {
    await start(withCalendar())
    await waitFor(() => expect(subjects()).toContain('Quarterly numbers'))
    fireEvent.click(sidebarRow(/^Sent/))
    await waitFor(() => expect(title()).toBe('Sent'))
    go('c')
    await waitFor(() => expect(inCalendar()).not.toBeNull())
    expect(backButton()).toBeDisabled()
    press('m')
    await waitFor(() => expect(inMonth()).not.toBeNull())
    back()
    await waitFor(() => expect(inMonth()).toBeNull())
    expect(inCalendar()).not.toBeNull()

    fireEvent.click(railItem(/^Mail/))
    await waitFor(() => expect(title()).toBe('Sent'))
    back()
    await waitFor(() => expect(title()).toBe('Inbox'))
  })

  it('keeps a switch made before the last render’s effects ran', async () => {
    await start(withCalendar())
    await waitFor(() => expect(subjects()).toContain('Quarterly numbers'))
    fireEvent.click(sidebarRow(/^Sent/))
    await waitFor(() => expect(title()).toBe('Sent'))
    go('c')
    await waitFor(() => expect(inCalendar()).not.toBeNull())

    // A slow machine lets a click in once React has drawn a render, before it runs that render's effects
    await new Promise<void>((done) => {
      const drawn = new MutationObserver(() => {
        drawn.disconnect()
        fireEvent.click(railItem(/^Mail/))
        done()
      })
      drawn.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true })
      FakeEvents.current!.onmessage!({ data: JSON.stringify({ type: 'calendar' }) })
    })
    await waitFor(() => expect(title()).toBe('Sent'))
    back()
    await waitFor(() => expect(title()).toBe('Inbox'))
  })

  it('goes back across a link to where it was followed from', async () => {
    await start(withCalendar())
    await waitFor(() => expect(subjects()).toContain('Quarterly numbers'))
    fireEvent.click(sidebarRow(/^Sent/))
    await waitFor(() => expect(title()).toBe('Sent'))
    emit({ type: 'link', url: 'dispatch://calendar?view=month' })
    await waitFor(() => expect(inMonth()).not.toBeNull())

    back()
    await waitFor(() => expect(title()).toBe('Sent'))
    ahead()
    await waitFor(() => expect(inMonth()).not.toBeNull())
  })

  it('goes home when the section shown is chosen again', async () => {
    await start(withCalendar())
    await waitFor(() => expect(subjects()).toContain('Quarterly numbers'))
    fireEvent.click(sidebarRow(/^Sent/))
    await waitFor(() => expect(subjects()).toEqual(['Re: Lunch on Friday?']))
    press('o')
    await waitFor(() => expect(reading()).not.toBeNull())

    fireEvent.click(railItem(/^Mail/))
    await waitFor(() => expect(title()).toBe('Inbox'))
    expect(reading()).toBeNull()
    back()
    await waitFor(() => expect(reading()).not.toBeNull())

    go('c')
    await waitFor(() => expect(inCalendar()).not.toBeNull())
    press('m')
    await waitFor(() => expect(inMonth()).not.toBeNull())
    go('c')
    await waitFor(() => expect(inMonth()).toBeNull())
  })

  it('takes no step for what another section keeps as the selection moves', async () => {
    await start()
    await waitFor(() => expect(subjects()).toContain('Quarterly numbers'))
    press('o')
    await waitFor(() => expect(reading()).not.toBeNull())
    fireEvent.click(sidebarRow(/^Sent/))
    await waitFor(() => expect(subjects()).toEqual(['Re: Lunch on Friday?']))
    emit({ type: 'link', url: 'dispatch://calendar' })
    await waitFor(() => expect(inCalendar()).not.toBeNull())
    back()
    await waitFor(() => expect(title()).toBe('Sent'))
    back()
    await waitFor(() => expect(reading()).not.toBeNull())
    expect(title()).not.toBe('Sent')
    back()
    await waitFor(() => expect(reading()).toBeNull())

    ahead()
    await waitFor(() => expect(reading()).not.toBeNull())
    ahead()
    await waitFor(() => expect(title()).toBe('Sent'))
  })

  it('takes a search as one step, whatever words it is changed to', async () => {
    await start()
    await waitFor(() => expect(subjects()).toContain('Quarterly numbers'))
    const searchFor = (text: string) => {
      press('/')
      const field = screen.getByRole('combobox', { name: 'Search' })
      fireEvent.change(field, { target: { value: text } })
      fireEvent.submit(field.closest('form')!)
    }
    searchFor('lunch')
    await waitFor(() => expect(title()).toBe('Search'))
    searchFor('numbers')
    await waitFor(() => expect(subjects()).toEqual(['Quarterly numbers']))
    back()
    await waitFor(() => expect(title()).toBe('Inbox'))
    ahead()
    await waitFor(() => expect(subjects()).toEqual(['Quarterly numbers']))
  })

  it('goes back and ahead with the mouse’s side buttons', async () => {
    await start()
    await waitFor(() => expect(subjects()).toContain('Quarterly numbers'))
    fireEvent.click(sidebarRow(/^Sent/))
    await waitFor(() => expect(title()).toBe('Sent'))
    fireEvent.mouseUp(window, { button: 3 })
    await waitFor(() => expect(title()).toBe('Inbox'))
    fireEvent.mouseUp(window, { button: 4 })
    await waitFor(() => expect(title()).toBe('Sent'))
  })

  it('drops what lay ahead once somewhere new is gone to', async () => {
    await start()
    await waitFor(() => expect(subjects()).toContain('Quarterly numbers'))
    emit({ type: 'link', url: 'dispatch://calendar' })
    await waitFor(() => expect(inCalendar()).not.toBeNull())
    back()
    await waitFor(() => expect(title()).toBe('Inbox'))
    fireEvent.click(sidebarRow(/^Sent/))
    await waitFor(() => expect(title()).toBe('Sent'))
    expect(forwardButton()).toBeDisabled()
  })
})
