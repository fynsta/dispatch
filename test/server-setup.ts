import { Agent, setGlobalDispatcher } from 'undici'
import { afterAll } from 'vitest'
import { setPlatform } from '../server/platform.ts'
import { platform, remove, userData } from './platform.ts'

setPlatform(platform)

process.env.DISPATCH_SPEECH_HELPER ??= 'none'
process.env.DISPATCH_WHISPER ??= 'none'
process.env.DISPATCH_SPOTLIGHT_HELPER ??= 'none'
process.env.DISPATCH_TRANSLATE_HELPER ??= 'none'
process.env.DISPATCH_MAIL_DNS ??= 'none'

// fetch keeps a connection open for the next request, which Windows resets once a test's server has gone
setGlobalDispatcher(new Agent({ pipelining: 0 }))

const fetchHere = globalThis.fetch
globalThis.fetch = (input, init) => {
  const { hostname } = new URL(input instanceof Request ? input.url : String(input))
  if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(hostname)) return Promise.reject(new Error(`A test reached ${hostname}; stand in what asks it.`))
  return fetchHere(input, init)
}

afterAll(() => remove(userData))
