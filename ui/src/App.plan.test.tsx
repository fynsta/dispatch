import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { account, FakeServer, mail, occurrence, Refusal } from '../../test/fake-backend'
import { firstShown } from '../../test/app'
import { App } from './App'

const me = account('a1', 'me@example.com', 'Me')

let today = new Date()
beforeEach(() => (today = new Date()))
const at = (days: number, hour: number, minute = 0) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + days, hour, minute).toISOString()
const dayOf = (days: number) => {
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const calendar = (id: string, name: string) => ({ id, source: 'a1', name, color: null, writable: true, hidden: false, error: null, checked: null })

function withPlan() {
  const server = new FakeServer({ accounts: [me], mail: [mail({ subject: 'Hello' })] })
  server.calendars = [calendar('home', 'Home'), calendar('plan', 'Plan')]
  server.settings = { planCalendar: 'plan' }
  return server
}

async function start(server: FakeServer) {
  server.install()
  render(<App />)
  await waitFor(() => expect(firstShown('.list-row')).toBeTruthy())
  return server
}

const press = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(window, { key, ...init })
const showCalendar = async () => {
  press('g')
  press('c')
  await waitFor(() => expect(firstShown('.calendar')).toBeTruthy())
}

describe('the line that makes an event, with a plan calendar', () => {
  const typed = async (text: string) => {
    press('b')
    const input = await screen.findByRole('textbox', { name: 'New event' })
    fireEvent.change(input, { target: { value: text } })
    return input
  }
  const read = () => document.querySelector('.quick-event .quick-line-read')!.textContent

  it('adds a line without a time to the quick tasks of its day', async () => {
    const server = await start(withPlan())
    const input = await typed('Call grandma tomorrow')
    expect(read()).toContain('To-do')
    expect(read()).toContain('with the quick tasks')
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(server.changed).toEqual([{ planned: { title: 'Call grandma', day: dayOf(1) } }]))
    expect(await screen.findByText(/Planned “Call grandma”/)).toBeTruthy()
  })

  it('plans a line without a day today', async () => {
    const server = await start(withPlan())
    fireEvent.keyDown(await typed('Vitamin D 2m'), { key: 'Enter' })
    await waitFor(() => expect(server.changed).toEqual([{ planned: { title: 'Vitamin D', day: dayOf(0), minutes: 2 } }]))
  })

  it('gives a line with a length but no time to the day’s first free time', async () => {
    const server = await start(withPlan())
    const input = await typed('Study 2h tomorrow')
    expect(read()).toContain('at the first free time')
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(server.changed).toEqual([{ planned: { title: 'Study', day: dayOf(1), minutes: 120 } }]))
  })

  it('makes a line with a time a to-do in the plan calendar', async () => {
    const server = await start(withPlan())
    fireEvent.keyDown(await typed('Study tomorrow 9:00'), { key: 'Enter' })
    await waitFor(() => expect(server.changed).toEqual([{ made: { calendar: 'plan', summary: 'Study', location: '', allDay: false, start: at(1, 9), end: at(1, 10) } }]))
  })

  it('makes what repeats at a time or names a place an event in another calendar', async () => {
    const server = await start(withPlan())
    const input = await typed('Lunch tomorrow 12:30 at Café Rosa')
    expect(read()).toContain('Event')
    expect(read()).not.toContain('To-do')
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(server.changed).toMatchObject([{ made: { calendar: 'home', summary: 'Lunch' } }]))
  })

  it('plans a line that repeats without a clock time as a to-do of its own, from the part of the day it names', async () => {
    const server = await start(withPlan())
    const input = await typed('Vitamin D 2m every 3 days morning')
    expect(read()).toContain('To-do')
    expect(read()).toContain('Every 3 days')
    expect(read()).toMatch(/at the first free time from 8:00/)
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(server.changed).toHaveLength(1))
    expect(server.changed[0]).toEqual({ planned: { title: 'Vitamin D', day: dayOf(0), minutes: 2, repeat: 'FREQ=DAILY;INTERVAL=3', at: '08:00' } })
  })

  it('plans a longer line that repeats the same way', async () => {
    const server = await start(withPlan())
    fireEvent.keyDown(await typed('Run 30m every day'), { key: 'Enter' })
    await waitFor(() => expect(server.changed).toEqual([{ planned: { title: 'Run', day: dayOf(0), minutes: 30, repeat: 'FREQ=DAILY' } }]))
  })

  it('starts a line that repeats on the day it names', async () => {
    const server = await start(withPlan())
    fireEvent.keyDown(await typed('Run 30m every week in 3 days'), { key: 'Enter' })
    await waitFor(() => expect(server.changed).toEqual([{ planned: { title: 'Run', day: dayOf(3), minutes: 30, repeat: 'FREQ=WEEKLY' } }]))
  })

  it('makes a line with a part of the day that does not repeat an event at that time', async () => {
    const server = await start(withPlan())
    const input = await typed('Dinner with Anna tomorrow evening')
    expect(read()).toContain('To-do')
    expect(read()).not.toContain('with the quick tasks')
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(server.changed).toMatchObject([{ made: { calendar: 'plan', summary: 'Dinner with Anna', allDay: false } }]))
  })

  it('keeps the place of a to-do, as an event in the plan calendar', async () => {
    const server = await start(withPlan())
    const input = await typed('Yoga 1h every week tomorrow morning at Studio Nord')
    fireEvent.keyDown(input, { key: 't', metaKey: true })
    expect(read()).toContain('To-do')
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(server.changed).toMatchObject([{ made: { calendar: 'plan', summary: 'Yoga', location: 'Studio Nord', repeat: 'FREQ=WEEKLY' } }]))
  })

  it('turns a to-do into an event and back with ⌘T', async () => {
    const server = await start(withPlan())
    const input = await typed('Study tomorrow 9:00')
    expect(read()).toContain('To-do')
    fireEvent.keyDown(input, { key: 't', metaKey: true })
    expect(read()).toContain('Event')
    expect(read()).not.toContain('To-do')
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(server.changed).toMatchObject([{ made: { calendar: 'home', summary: 'Study' } }]))
  })

  it('says neither without a plan calendar', async () => {
    const server = withPlan()
    server.settings = {}
    await start(server)
    await typed('Call grandma tomorrow')
    expect(read()).not.toContain('To-do')
    expect(read()).not.toContain('Event')
  })
})

describe('what there is to do, in the calendar', () => {
  function withTodos() {
    const server = withPlan()
    server.occurrences = [
      occurrence('Study', at(0, 10), at(0, 12), { calendar: 'plan', todo: 'open' }),
      occurrence('✓ Essay', at(0, 13), at(0, 14), { calendar: 'plan', todo: 'done' }),
      occurrence('Quick tasks · 2', at(0, 15), at(0, 15, 10), { calendar: 'plan', todo: 'open' }),
      occurrence('Dentist', at(0, 16), at(0, 17), { calendar: 'home' }),
    ]
    server.eventDetails[server.occurrences[2].id] = { description: '- ☐ Call grandma\n- ☑ Vitamin D · 2m\n- ☐ Pay rent\n\nBring the folder.' }
    return server
  }

  it('is ticked on its block', async () => {
    const server = await start(withTodos())
    await showCalendar()
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Done: Study' }))
    await waitFor(() => expect(server.changed).toEqual([{ ticked: { id: server.occurrences[0].id, done: true } }]))
  })

  it('shows what is done without its mark, and unticks it', async () => {
    const server = await start(withTodos())
    await showCalendar()
    const tick = await screen.findByRole('checkbox', { name: 'Not done: Essay' })
    expect(tick).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('button', { name: /^Essay/ })).toHaveClass('done')
    fireEvent.click(tick)
    await waitFor(() => expect(server.changed).toEqual([{ ticked: { id: server.occurrences[1].id, done: false } }]))
  })

  it('has no tick outside the plan calendar', async () => {
    await start(withTodos())
    await showCalendar()
    await screen.findByRole('checkbox', { name: 'Done: Study' })
    expect(screen.queryByRole('checkbox', { name: /Dentist/ })).toBeNull()
  })

  it('lists a batch’s lines in its card, each to tick', async () => {
    const server = await start(withTodos())
    await showCalendar()
    fireEvent.click(await screen.findByRole('button', { name: /^Quick tasks · 2/ }))
    const card = await screen.findByRole('complementary', { name: 'Event' })
    const line = (name: string) => within(card).getByRole('checkbox', { name })
    await waitFor(() => expect(line('Call grandma')).not.toBeChecked())
    expect(line('Vitamin D · 2 min')).toBeChecked()
    expect(within(card).getByText('Bring the folder.')).toBeTruthy()
    fireEvent.click(line('Pay rent'))
    await waitFor(() => expect(server.changed).toEqual([{ ticked: { id: server.occurrences[2].id, line: 2, done: true } }]))
  })

  it('says in its card how many days in a row one that repeats was ticked', async () => {
    const server = withTodos()
    server.occurrences.push(
      occurrence('Stretch', at(0, 8), at(0, 8, 5), { calendar: 'plan', todo: 'open', repeats: true }),
      occurrence('Standup', at(0, 18), at(0, 19), { calendar: 'home', repeats: true }),
      occurrence('Read', at(0, 20), at(0, 20, 30), { calendar: 'plan', todo: 'open', repeats: true }),
    )
    server.streaks = { [server.occurrences[4].id]: 3, [server.occurrences[5].id]: 9 }
    await start(server)
    await showCalendar()
    const opened = async (name: string) => {
      fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${name}`) }))
      await waitFor(() => expect(within(screen.getByRole('complementary', { name: 'Event' })).getByRole('heading', { name })).toBeTruthy())
    }
    await opened('Stretch')
    expect(await screen.findByText(/3 in a row/)).toBeTruthy()
    await opened('Standup')
    expect(screen.queryByText(/in a row/)).toBeNull()
    await opened('Stretch')
    await screen.findByText(/3 in a row/)
    await opened('Read')
    expect(screen.queryByText(/in a row/)).toBeNull()
  })

  it('says nothing of a row before the second day', async () => {
    const server = withTodos()
    server.occurrences.push(occurrence('Stretch', at(0, 8), at(0, 8, 5), { calendar: 'plan', todo: 'open', repeats: true }))
    server.streaks = { [server.occurrences[4].id]: 1 }
    await start(server)
    await showCalendar()
    fireEvent.click(await screen.findByRole('button', { name: /^Stretch/ }))
    await waitFor(() => expect(server.requests('GET plan/streak')[0]?.result).toBeDefined())
    expect(screen.queryByText(/in a row/)).toBeNull()
  })

  it('says in its card when it was moved for not being done, and puts it back', async () => {
    const server = withTodos()
    server.movedFrom = { [server.occurrences[0].id]: at(0, 8) }
    await start(server)
    await showCalendar()
    fireEvent.click(await screen.findByRole('button', { name: /^Study/ }))
    const card = await screen.findByRole('complementary', { name: 'Event' })
    expect(await within(card).findByText(/^Moved from .*8:00 AM/)).toBeTruthy()
    fireEvent.click(within(card).getByRole('button', { name: 'Put back' }))
    await waitFor(() => expect(server.changed).toEqual([{ back: server.occurrences[0].id }]))
    expect(await screen.findByText('Put “Study” back')).toBeTruthy()
  })

  it('says nothing of moving in the card of what stayed where it was, or of an event', async () => {
    const server = withTodos()
    await start(server)
    await showCalendar()
    fireEvent.click(await screen.findByRole('button', { name: /^Study/ }))
    await waitFor(() => expect(server.requests('GET plan/moving')[0]?.result).toBeDefined())
    expect(screen.queryByText(/Moved from/)).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: /^Dentist/ }))
    await waitFor(() => expect(within(screen.getByRole('complementary', { name: 'Event' })).getByRole('heading', { name: 'Dentist' })).toBeTruthy())
    expect(server.requests('GET plan/moving')).toHaveLength(1)
  })

  it('saves a day without moving that is added in Settings', async () => {
    const server = withPlan()
    server.settings = { ...server.settings, planMoves: true }
    await start(server)
    press('k', { metaKey: true })
    fireEvent.click(await screen.findByText('Manage calendars'))
    fireEvent.click(await screen.findByRole('button', { name: /Add days off/ }))
    await waitFor(() => expect(server.requests('POST settings').at(-1)?.body).toEqual({ planDaysOff: [{ from: dayOf(0), to: dayOf(0) }] }))
  })

  describe('a to-do’s hours of its own', () => {
    const OWN = 'Move only at certain hours'
    async function cardOf(name: string, settings: object, hours?: [string, string][], stays = false) {
      const server = withTodos()
      server.settings = { ...server.settings, ...settings }
      server.occurrences.push(occurrence('Stretch', at(0, 8), at(0, 8, 5), { calendar: 'plan', todo: 'open', repeats: true }))
      const { id } = server.occurrences.find((o) => o.summary.endsWith(name))!
      if (hours) server.moveHours = { [id]: hours }
      if (stays) server.staying = [id]
      await start(server)
      await showCalendar()
      fireEvent.click(await screen.findByRole('button', { name: (shown) => shown.startsWith(name) }))
      const card = within(await screen.findByRole('complementary', { name: 'Event' }))
      await waitFor(() => expect(server.requests('GET plan/moving')[0]?.result).toBeDefined())
      return { server, id, card }
    }

    it('are given in its card, from the hours of Settings on', async () => {
      const { server, id, card } = await cardOf('Stretch', { planMoves: true, planMoveHours: { [new Date().getDay()]: [['09:00', '18:00']] } })
      expect(card.queryByRole('combobox', { name: 'From' })).toBeNull()
      fireEvent.click(await card.findByRole('checkbox', { name: OWN }))
      expect(server.changed).toEqual([{ hours: { id, hours: [['09:00', '18:00']] } }])
      const until = await card.findByRole('combobox', { name: 'Until' })
      fireEvent.focus(until)
      fireEvent.change(until, { target: { value: '11:00' } })
      fireEvent.keyDown(until, { key: 'Enter' })
      expect(server.changed.at(-1)).toEqual({ hours: { id, hours: [['09:00', '11:00']] } })
      expect(card.getByRole('combobox', { name: 'Until' })).toHaveAttribute('data-value', '11:00')
    })

    it('are as they were again when they could not be saved', async () => {
      const { server, card } = await cardOf('Stretch', { planMoves: true })
      server.on('PUT plan/hours', () => {
        throw new Refusal('Give hours long enough for its 5 minutes.', 400)
      })
      fireEvent.click(await card.findByRole('checkbox', { name: OWN }))
      expect(await screen.findByText(/^Its hours were not saved/)).toBeTruthy()
      await waitFor(() => expect(card.getByRole('checkbox', { name: OWN })).not.toBeChecked())
      expect(server.changed).toEqual([])
    })

    it('stay as saved last when an earlier change fails after it', async () => {
      const { server, id, card } = await cardOf('Stretch', { planMoves: true }, [['06:00', '11:00']])
      let refuse!: () => void
      const first = new Promise<never>((_, reject) => (refuse = () => reject(new Refusal('It could not be written.'))))
      server.on('PUT plan/hours', ({ body }) => {
        if (body.hours[0][1] === '10:00') return first
        server.moveHours = { [id]: body.hours }
        return {}
      })
      const until = await card.findByRole('combobox', { name: 'Until' })
      for (const time of ['10:00', '09:00']) {
        fireEvent.focus(until)
        fireEvent.change(until, { target: { value: time } })
        fireEvent.keyDown(until, { key: 'Enter' })
      }
      await waitFor(() => expect(server.moveHours[id]).toEqual([['06:00', '09:00']]))
      refuse()
      expect(await screen.findByText(/^Its hours were not saved/)).toBeTruthy()
      expect(until).toHaveAttribute('data-value', '09:00')
    })

    it('are shown once it has them, and taken away by unticking', async () => {
      const { server, id, card } = await cardOf('Stretch', { planMoves: true }, [['06:00', '11:00']])
      expect(await card.findByRole('combobox', { name: 'From' })).toHaveAttribute('data-value', '06:00')
      fireEvent.click(card.getByRole('checkbox', { name: OWN }))
      expect(server.changed).toEqual([{ hours: { id, hours: null } }])
      expect(card.queryByRole('combobox', { name: 'From' })).toBeNull()
    })

    it.each(['Study', 'Quick tasks · 2'])('are given in the card of one that does not repeat as well (%s)', async (name) => {
      const { server, id, card } = await cardOf(name, { planMoves: true, planMoveHours: { [new Date().getDay()]: [['09:00', '18:00']] } })
      fireEvent.click(card.getByRole('checkbox', { name: OWN }))
      expect(server.changed).toEqual([{ hours: { id, hours: [['09:00', '18:00']] } }])
      expect(await card.findByRole('combobox', { name: 'From' })).toHaveAttribute('data-value', '09:00')
    })

    it('are not offered by one that would not move', async () => {
      const { card } = await cardOf('Study', { planMoves: true }, undefined, true)
      expect(card.queryByRole('checkbox', { name: OWN })).toBeNull()
    })

    it.each(['Stretch', 'Study'])('are not offered while nothing is moved (%s)', async (name) => {
      const { card } = await cardOf(name, {})
      expect(card.queryByRole('checkbox', { name: OWN })).toBeNull()
    })
  })
})
