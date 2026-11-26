import { beforeEach, expect, it, vi } from 'vitest'
import * as api from './api'
import { logUncaught } from './uncaught'
import { standIn } from '../../test/stand-in'

vi.mock('./api', { spy: true })

beforeEach(() => standIn(api, { call: async () => ({}) }))

it('sends uncaught errors and rejections to the log', () => {
  const target = new EventTarget()
  logUncaught(target)
  const thrown = new TypeError('cannot read x')
  target.dispatchEvent(Object.assign(new Event('error'), { error: thrown, message: 'Uncaught TypeError: cannot read x' }))
  target.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: 'refused' }))
  expect(api.call).toHaveBeenCalledWith('POST /api/window-error', { message: 'cannot read x', stack: thrown.stack })
  expect(api.call).toHaveBeenCalledWith('POST /api/window-error', { message: 'refused' })
})
