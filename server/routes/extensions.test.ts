import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import express from 'express'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import * as extensions from '../extensions/extensions.ts'
import { extensionsRoutes } from './extensions.ts'
import { standIn } from '../../test/stand-in.ts'

vi.mock('../extensions/extensions.ts', { spy: true })

const inDotFolder = join(mkdtempSync(join(tmpdir(), 'dispatch-ext-')), '.config', 'cleanup')
mkdirSync(inDotFolder, { recursive: true })
writeFileSync(join(inDotFolder, 'main.js'), 'export default () => {}')

let server
let base = ''

beforeAll(async () => {
  const app = express()
  app.use(express.json())
  extensionsRoutes(app)
  server = app.listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${server.address().port}`
})

afterAll(() => server.close())

beforeEach(() => standIn(extensions, { scriptOf: () => join(inDotFolder, 'main.js') }))

it('serves a script kept under a folder whose name starts with a dot', async () => {
  const response = await fetch(`${base}/api/extensions/cleanup/main.js`)
  expect(response.status).toBe(200)
  expect(await response.text()).toBe('export default () => {}')
})

it('keeps nothing for an extension that saves undefined', async () => {
  const response = await fetch(`${base}/api/extensions/cleanup/data`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data: undefined }) })
  expect(response.status).toBe(200)
  expect(await (await fetch(`${base}/api/extensions/cleanup/data`)).json()).toEqual({ data: null })
})
