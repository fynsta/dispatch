import { call, itemOf, messageAsked } from '../api'
import { isFeed } from '../mail/threadFacts'
import { language, t, tn } from '../i18n'
import { folderName } from '../mail/folders'
import { accountName } from '../../../server/accounts/names.ts'
import type { Command, Dispatch } from '../../../extensions/dispatch'
import type { Asked } from './ExtensionDialogs'
import type { Toasting } from '../app/toast'
import type { Screen } from '../app/screen'

/** What the window lends an extension's `Dispatch`. */
export type Host = {
  addCommand: (command: Command) => void
  ask: (asked: Asked | null) => void
  notify: Toasting['notify']
  remember: Screen['remember']
  aiReady: () => boolean
}

/** The `dispatch` given to the extension `id`'s main.js, and what turning it off runs. */
export function extensionApi(id: string, host: Host): { dispatch: Dispatch; unloaders: (() => void)[] } {
  const unloaders: (() => void)[] = []
  const ask = <T>(make: (resolve: (value: T) => void) => Asked) => new Promise<T>((resolve) => host.ask(make(resolve)))
  const dispatch: Dispatch = {
    language,
    commands: { add: host.addCommand },
    accounts: { list: async () => (await call('GET /api/accounts')).map((a) => ({ ...a, label: accountName(a) })) },
    folders: {
      list: async () => (await call('GET /api/folders')).flatMap((r) => ('folders' in r && !isFeed(r) ? [{ ...r, folders: r.folders.map((f) => ({ ...f, name: folderName(f) })) }] : [])),
    },
    mail: {
      list: async (account, folder, q) => {
        const { messages, more } = await call('GET /api/every', { account, folder, ...(q && { q }) })
        return { messages, more: more === true }
      },
      read: async (message) => {
        const { html, text } = await call('GET /api/message', messageAsked(message))
        return { html, text }
      },
      trash: async (messages) => {
        const { undo } = await call('POST /api/move', { items: messages.map(itemOf), to: 'trash' })
        host.remember({ run: async () => void (await call('POST /api/restore', { moves: undo })) })
        host.notify(tn(messages.length, 'Deleted', '{n} deleted'), true)
      },
    },
    ai: {
      ready: host.aiReady,
      answer: async (request) => (await call('POST /api/ai/answer', request)).text,
      cost: async (tokens) => (await call('POST /api/ai/cost', tokens)).cost,
    },
    data: {
      load: async () => (await call('GET /api/extensions/:id/data', { id })).data,
      save: async (data) => void (await call('PUT /api/extensions/:id/data', { id }, { data })),
    },
    ui: {
      form: (form) => ask((resolve) => ({ kind: 'form', form, resolve })),
      review: (review) => ask((resolve) => ({ kind: 'review', review, resolve })),
      progress: (label) => {
        const stopping = new AbortController()
        const shown = { kind: 'progress' as const, label, done: 0, total: 0, stop: () => stopping.abort() }
        host.ask(shown)
        return {
          signal: stopping.signal,
          step: (done, total) => host.ask({ ...shown, done, total }),
          close: () => host.ask(null),
        }
      },
      toast: (text) => host.notify(text),
    },
    onUnload: (fn) => void unloaders.push(fn),
  }
  return { dispatch, unloaders }
}

export const failed = (name: string, error: unknown) => t('{extension} failed: {error}', { extension: name, error: error instanceof Error ? error.message : String(error) })
