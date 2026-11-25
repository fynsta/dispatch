import { getSecret, hasSecret, removeSecret, setSecret } from '../secrets.ts'
import { computer } from '../text/system.ts'
import { t } from '../text/words.ts'

export type Asked = { id: string; name: string; own?: string }

export const keyId = (area: 'ai' | 'speech', provider: string) => `${area}:${provider}`

export const keyAt = (id: string) => (hasSecret(id) ? getSecret(id) : null)

export const keepKey = (id: string, key: string) => (key.trim() ? setSecret(id, key.trim()) : removeSecret(id))

export const lastFour = (key: string | null) => (key ? key.slice(-4) : null)

export const bearer = (key: string | null): Record<string, string> => (key ? { authorization: `Bearer ${key}` } : {})

export async function listModels(asked: Asked, base: string, key: string | null): Promise<{ id: string; created?: number }[]> {
  const response = await reach(asked, base, `${base}/models`, { headers: bearer(key) })
  if (!response.ok) throw await refused(asked, response)
  return (await response.json()).data ?? []
}

export const baseOf = (given: string | undefined, own: string | undefined) => (given?.trim() || own || '').replace(/\/+$/, '')

const named = (name: string) => {
  const shown = t(name)
  return shown[0].toUpperCase() + shown.slice(1)
}

export const unanswered = ({ name, own }: Asked, base: string) =>
  new Error(base && base !== own ? t('Nothing answers at {address}. Is the server running?', { address: base }) : computer(t('{name} can’t be reached. Is this Mac online?', { name: named(name) })))

export async function reach(asked: Asked, base: string, url: string, init: RequestInit) {
  try {
    return await fetch(url, init)
  } catch (error) {
    if (init.signal?.aborted) throw error
    throw unanswered(asked, base)
  }
}

export async function refused(asked: Asked, response: Response) {
  const body = await response.json().catch(() => ({}))
  return refusedWith(asked, response.status, body.error?.message ?? (typeof body.error === 'string' ? body.error : typeof body.message === 'string' ? body.message : ''))
}

export function refusedWith({ id, name }: Asked, status: number, said: string) {
  const shown = named(name)
  const more = said ? ` (${said})` : ''
  if (status === 401 || (status === 403 && id !== 'gemini') || /api key not valid/i.test(said)) return new Error(t('{name} didn’t accept the key.', { name: shown }))
  if (status === 429) return new Error(t('{name} is getting too many requests, or the key has no credit left.', { name: shown }) + more)
  if (status === 404) return new Error(t('{name} doesn’t know that model.', { name: shown }) + more)
  return new Error(said ? t('{name} answered {status}: {said}', { name: shown, status, said }) : t('{name} answered {status}.', { name: shown, status }))
}
