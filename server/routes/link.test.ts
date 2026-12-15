import express from 'express'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { ownReminders } from '../calendar/choices.ts'
import { localRules } from '../mail/rules.ts'
import { linkRoutes } from './link.ts'

let server
let base = ''

beforeAll(async () => {
  const app = express()
  app.use(express.json())
  linkRoutes(app, { calendarNews: () => {} })
  server = app.listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${server.address().port}`
})

afterAll(() => server.close())

it('keeps the blocked senders of filters a Mac hands over', async () => {
  const blocked = { id: 'b1', when: { senders: ['spam@example.com'] }, then: { spam: true, read: true }, name: 'Blocked senders' }
  const response = await fetch(`${base}/api/link/rules`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rules: { a1: [blocked] } }) })
  expect(response.status).toBe(200)
  expect(localRules()).toEqual({ a1: [blocked] })
})

it('keeps the reminders of calendars a Mac hands over', async () => {
  const choices = { subscriptions: [], names: {}, colors: {}, hidden: [], reminders: { 'cal-1': { 'event-1': [10] } } }
  const response = await fetch(`${base}/api/link/calendars`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ choices }) })
  expect(response.status).toBe(200)
  expect(ownReminders('cal-1', 'event-1')).toEqual([10])
})
