// What asking a provider the user brings a key for has in common: AI's (ai.ts) and speech's (speech.ts).
import { getSecret, hasSecret, removeSecret, setSecret } from '../secrets.ts'
import { computer } from '../text/system.ts'
import { t } from '../text/words.ts'

/** A provider by its ID and the name it is shown by, and its `own` address; 'other' is a server the user gives the address of. */
export type Asked = { id: string; name: string; own?: string }

/** Where the key the user gives a provider is kept, sealed: `ai:openai`, `speech:groq`. */
export const keyId = (area: 'ai' | 'speech', provider: string) => `${area}:${provider}`

/** The key kept under `id`, or null. */
export const keyAt = (id: string) => (hasSecret(id) ? getSecret(id) : null)

/** Keeps `key` under `id`, or removes it when empty. */
export const keepKey = (id: string, key: string) => (key.trim() ? setSecret(id, key.trim()) : removeSecret(id))

/** A key as Settings shows it: its last four characters. */
export const lastFour = (key: string | null) => (key ? key.slice(-4) : null)

/** The header that gives a provider `key`, none without one. */
export const bearer = (key: string | null): Record<string, string> => (key ? { authorization: `Bearer ${key}` } : {})

/** The models a server speaking OpenAI's API at `base` lists for `key`. */
export async function listModels(asked: Asked, base: string, key: string | null): Promise<{ id: string; created?: number }[]> {
  const response = await reach(asked, base, `${base}/models`, { headers: bearer(key) })
  if (!response.ok) throw await refused(asked, response)
  return (await response.json()).data ?? []
}

/** The address a provider is asked at: the one given for a server, else its own, without a trailing slash. */
export const baseOf = (given: string | undefined, own: string | undefined) => (given?.trim() || own || '').replace(/\/+$/, '')

const named = (name: string) => {
  const shown = t(name)
  return shown[0].toUpperCase() + shown.slice(1)
}

/** The error for a provider asked at `base` that doesn't answer: an address the user gave, or the provider's own. */
export const unanswered = ({ name, own }: Asked, base: string) =>
  new Error(base && base !== own ? t('Nothing answers at {address}. Is the server running?', { address: base }) : computer(t('{name} can’t be reached. Is this Mac online?', { name: named(name) })))

/** `fetch`, but throws a message for the user when the provider at `base` can't be reached. */
export async function reach(asked: Asked, base: string, url: string, init: RequestInit) {
  try {
    return await fetch(url, init)
  } catch (error) {
    if (init.signal?.aborted) throw error
    throw unanswered(asked, base)
  }
}

/** An Error with a message for the user, from a provider's failed response. */
export async function refused(asked: Asked, response: Response) {
  const body = await response.json().catch(() => ({}))
  return refusedWith(asked, response.status, body.error?.message ?? (typeof body.error === 'string' ? body.error : typeof body.message === 'string' ? body.message : ''))
}

/** An Error with a message for the user, from a provider's refusal with `status` and what it `said`. Google answers 403 for more than a refused key. */
export function refusedWith({ id, name }: Asked, status: number, said: string) {
  const shown = named(name)
  const more = said ? ` (${said})` : ''
  if (status === 401 || (status === 403 && id !== 'gemini') || /api key not valid/i.test(said)) return new Error(t('{name} didn’t accept the key.', { name: shown }))
  if (status === 429) return new Error(t('{name} says to slow down, or the key has no credit left.', { name: shown }) + more)
  if (status === 404) return new Error(t('{name} doesn’t know that model.', { name: shown }) + more)
  return new Error(said ? t('{name} answered {status}: {said}', { name: shown, status, said }) : t('{name} answered {status}.', { name: shown, status }))
}
