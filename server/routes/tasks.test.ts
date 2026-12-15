import express from 'express'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import * as tasks from '../tasks/tasks.ts'
import { tasksRoutes } from './tasks.ts'
import { standIn } from '../../test/stand-in.ts'

vi.mock('../tasks/tasks.ts', { spy: true })

let server
let base = ''

beforeAll(async () => {
  const app = express()
  app.use(express.json())
  tasksRoutes(app, {})
  app.use((error, req, res, next) => res.status(error.status ?? 500).json({ error: error.message }))
  server = app.listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${server.address().port}`
})

afterAll(() => server.close())

beforeEach(() => standIn(tasks, { create: async () => null }))

it('says a task its list has not shown yet is made', async () => {
  const response = await fetch(`${base}/api/tasks`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ list: 'work', title: 'Order toner' }) })
  expect(response.status).toBe(404)
  expect(await response.json()).toEqual({ error: 'The task is made but doesn’t show yet.' })
})
