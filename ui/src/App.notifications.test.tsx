import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { emit } from '../../test/fake-backend'
import { press, start, startInTab } from '../../test/app'

type Shown = { title: string; options: NotificationOptions; onclick?: () => void }

function browser(permission: NotificationPermission, asked: NotificationPermission = permission) {
  const shown: Shown[] = []
  class FakeNotification {
    static permission = permission
    static requestPermission = vi.fn(async () => (FakeNotification.permission = asked))
    onclick?: () => void
    constructor(readonly title: string, readonly options: NotificationOptions) {
      shown.push(this)
    }
  }
  vi.stubGlobal('Notification', FakeNotification)
  return { shown, requestPermission: FakeNotification.requestPermission }
}

function openNotificationSettings() {
  press(',', { metaKey: true })
  fireEvent.click(screen.getByRole('tab', { name: 'Notifications' }))
}

afterEach(() => vi.unstubAllGlobals())

describe('notifications in a browser’s tab', () => {
  it('show what the server tells, and a click opens its message', async () => {
    const { shown } = browser('granted')
    const server = await startInTab()
    const numbers = server.mail.find((m) => m.messageId === '<numbers@test>')!
    const focus = vi.spyOn(window, 'focus').mockImplementation(() => {})
    emit({ type: 'notification', id: 'a1/7', title: 'Ben Okafor', body: 'Quarterly numbers', silent: true, opens: { type: 'open', id: numbers.id } })
    expect(shown.map(({ title, options }) => [title, options])).toEqual([['Ben Okafor', { body: 'Quarterly numbers', tag: 'a1/7', silent: true }]])
    act(() => shown[0].onclick!())
    expect(focus).toHaveBeenCalled()
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Quarterly numbers' })).toBeInTheDocument())
  })

  it('leave out mail the tab in front already lists', async () => {
    const { shown } = browser('granted')
    await startInTab()
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    emit({ type: 'notification', title: 'Anna Schmidt', body: 'Lunch?', silent: false, onScreen: true })
    expect(shown).toEqual([])
    hasFocus.mockReturnValue(false)
    emit({ type: 'notification', title: 'Anna Schmidt', body: 'Lunch?', silent: false, onScreen: true })
    expect(shown).toHaveLength(1)
  })

  it('show none until the browser allows them', async () => {
    const { shown } = browser('default')
    await startInTab()
    emit({ type: 'notification', title: 'Anna Schmidt', body: 'Lunch?', silent: false })
    expect(shown).toEqual([])
  })
})

describe('allowing notifications in Settings', () => {
  it('asks the browser, and is gone once allowed', async () => {
    const { requestPermission } = browser('default', 'granted')
    await startInTab()
    openNotificationSettings()
    fireEvent.click(screen.getByRole('button', { name: 'Allow notifications…' }))
    expect(requestPermission).toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Allow notifications…' })).toBeNull())
    expect(screen.queryByText(/in your browser’s settings/)).toBeNull()
  })

  it('says where to allow them once the browser has refused', async () => {
    browser('denied')
    await startInTab()
    openNotificationSettings()
    expect(screen.getByText('Allow notifications for this site in your browser’s settings.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Allow notifications…' })).toBeNull()
  })

  it('is offered only in a tab', async () => {
    browser('default')
    await start()
    openNotificationSettings()
    expect(screen.getByRole('switch', { name: 'Notify of new mail' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Allow notifications…' })).toBeNull()
  })
})
