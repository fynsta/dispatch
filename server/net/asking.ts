// What asking a provider the user brings a key for has in common: AI's (ai.ts) and speech's (speech.ts).
import { getSecret, hasSecret, removeSecret, setSecret } from '../secrets.ts'
import { computer } from '../text/system.ts'
import { t } from '../text/words.ts'

/** A provider by its ID and the name it is shown by; 'other' is a server the user gives the address of. */
export type Asked = { id: string; name: string }

/** Where the key the user gives a provider is kept, sealed: `ai:openai`, `speech:groq`. */
export const keyId = (area: 'ai' | 'speech', provider: string) => `${area}:${provider}`

/** The key kept under `id`, or null. */
export const keyAt = (id: string) => (hasSecret(id) ? getSecret(id) : null)

/** Keeps `key` under `id`, or removes it when empty. */
export const keepKey = (id: string, key: string) => (key.trim() ? setSecret(id, key.trim()) : removeSecret(id))

/** The address a provider is asked at: the one given for a server, else its own, without a trailing slash. */
export const baseOf = (given: string | undefined, own: string | undefined) => (given?.trim() || own || '').replace(/\/+$/, '')

const named = (name: string) => {
  const shown = t(name)
  return shown[0].toUpperCase() + shown.slice(1)
}

/** `fetch`, but throws a message for the user when the provider at `base` can't be reached. */
export async function reach({ id, name }: Asked, base: string, url: string, init: RequestInit) {
  try {
    return await fetch(url, init)
  } catch (error) {
    if (init.signal?.aborted) throw error
    throw new Error(id === 'other' ? t('Nothing answers at {address}. Is the server running?', { address: base }) : computer(t('{name} can’t be reached. Is this Mac online?', { name: named(name) })))
  }
}

/** An Error with a message for the user, from a provider's failed response. Google answers 403 for more than a refused key. */
export async function refused({ id, name }: Asked, response: Response) {
  const shown = named(name)
  const body = await response.json().catch(() => ({}))
  const said = body.error?.message ?? (typeof body.error === 'string' ? body.error : typeof body.message === 'string' ? body.message : '')
  const more = said ? ` (${said})` : ''
  if (response.status === 401 || (response.status === 403 && id !== 'gemini') || /api key not valid/i.test(said)) return new Error(t('{name} didn’t accept the key.', { name: shown }))
  if (response.status === 429) return new Error(t('{name} says to slow down, or the key has no credit left.', { name: shown }) + more)
  if (response.status === 404) return new Error(t('{name} doesn’t know that model.', { name: shown }) + more)
  return new Error(said ? t('{name} answered {status}: {said}', { name: shown, status: response.status, said }) : t('{name} answered {status}.', { name: shown, status: response.status }))
}
