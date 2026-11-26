import { call } from './api'

const toLog = (error: unknown) => (error instanceof Error ? { message: error.message, stack: error.stack } : { message: String(error) })

const send = (error: unknown) => void call('POST /api/window-error', toLog(error)).catch(() => {})

export function logUncaught(target: EventTarget) {
  target.addEventListener('error', (event) => send((event as ErrorEvent).error ?? (event as ErrorEvent).message))
  target.addEventListener('unhandledrejection', (event) => send((event as PromiseRejectionEvent).reason))
}
