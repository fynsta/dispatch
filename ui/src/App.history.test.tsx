import { fireEvent, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { go, press, reading, sidebarRow, start, subjects, title } from '../../test/app'

const back = () => press('[', { metaKey: true })
const ahead = () => press(']', { metaKey: true })

describe('going back and ahead', () => {
  it('steps through sections, folders and the conversation read', async () => {
    await start()
    await waitFor(() => expect(subjects()).toContain('Quarterly numbers'))
    fireEvent.click(sidebarRow(/^Sent/))
    await waitFor(() => expect(subjects()).toEqual(['Re: Lunch on Friday?']))
    press('o')
    await waitFor(() => expect(reading()).not.toBeNull())
    go('c')
    await waitFor(() => expect(document.querySelector('.calendar')).not.toBeNull())

    back()
    await waitFor(() => expect(reading()).not.toBeNull())
    back()
    await waitFor(() => expect(reading()).toBeNull())
    expect(title()).toBe('Sent')
    back()
    await waitFor(() => expect(title()).toBe('Inbox'))
    expect(screen.getByRole('button', { name: /^Go back/ })).toBeDisabled()

    ahead()
    await waitFor(() => expect(title()).toBe('Sent'))
    fireEvent.click(screen.getByRole('button', { name: /^Go forward/ }))
    await waitFor(() => expect(reading()).not.toBeNull())
    ahead()
    await waitFor(() => expect(document.querySelector('.calendar')).not.toBeNull())
    expect(screen.getByRole('button', { name: /^Go forward/ })).toBeDisabled()
  })

  it('takes no step for what another section keeps as the selection moves', async () => {
    await start()
    await waitFor(() => expect(subjects()).toContain('Quarterly numbers'))
    press('o')
    await waitFor(() => expect(reading()).not.toBeNull())
    fireEvent.click(sidebarRow(/^Sent/))
    await waitFor(() => expect(subjects()).toEqual(['Re: Lunch on Friday?']))
    go('c')
    await waitFor(() => expect(document.querySelector('.calendar')).not.toBeNull())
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
    go('c')
    await waitFor(() => expect(document.querySelector('.calendar')).not.toBeNull())
    fireEvent.mouseUp(window, { button: 3 })
    await waitFor(() => expect(title()).toBe('Inbox'))
    fireEvent.mouseUp(window, { button: 4 })
    await waitFor(() => expect(document.querySelector('.calendar')).not.toBeNull())
  })

  it('drops what lay ahead once somewhere new is gone to', async () => {
    await start()
    await waitFor(() => expect(subjects()).toContain('Quarterly numbers'))
    go('c')
    await waitFor(() => expect(document.querySelector('.calendar')).not.toBeNull())
    back()
    await waitFor(() => expect(title()).toBe('Inbox'))
    fireEvent.click(sidebarRow(/^Sent/))
    await waitFor(() => expect(title()).toBe('Sent'))
    expect(screen.getByRole('button', { name: /^Go forward/ })).toBeDisabled()
  })
})
