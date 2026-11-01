import { randomUUID } from 'node:crypto'
import { readData, writeData } from '../files.js'
import { t } from '../words.js'

/*
 * Templates, kept in templates.json as { id, name, accountId?, from?, to, cc, bcc, subject, text, attachments }: a message
 * saved to start others from, its recipients, subject, text and files (images in the text among them, by their `cid`),
 * and the account and address it was from. Its name is one word, typed after `;` in the composer, as a snippet's is.
 */

export const templates = () => readData('templates.json', [])
export const saveTemplates = (list) => writeData('templates.json', list)

/** A name as it is typed after `;`: one word, without the `;`. */
export const nameOf = (name) => String(name ?? '').trim().replace(/^;+/, '').replace(/\s+/g, '-')

const same = (a, b) => a.toLowerCase() === b.toLowerCase()

/** Every template, without what its files hold: their names, kinds and sizes. */
export const list = () =>
  templates().map(({ attachments, ...t }) => ({ ...t, attachments: attachments.map(({ content, ...file }) => file) }))

/** A template with its files, or undefined. */
export const get = (id) => templates().find((t) => t.id === id)

/** Saves `draft` as the template `name`, in place of one of that name; returns it, as `list` lists it. */
export function save(name, draft) {
  const named = nameOf(name)
  if (!named) throw new Error(t('A template needs a name.'))
  const all = templates()
  const before = all.find((t) => same(t.name, named))
  const template = {
    id: before?.id ?? randomUUID(),
    name: named,
    ...(draft.accountId && { accountId: draft.accountId }),
    ...(draft.from && { from: draft.from }),
    ...Object.fromEntries(['to', 'cc', 'bcc', 'subject', 'text'].map((field) => [field, String(draft[field] ?? '')])),
    attachments: (draft.attachments ?? []).map(({ filename, contentType, size, content, cid }) => ({ filename, contentType, size, content, ...(cid && { cid }) })),
  }
  saveTemplates(before ? all.map((t) => (t === before ? template : t)) : [...all, template])
  return list().find((t) => t.id === template.id)
}

/** Gives a template another name, unless another has it. */
export function rename(id, name) {
  const named = nameOf(name)
  const all = templates()
  if (!named) throw new Error(t('A template needs a name.'))
  if (all.some((t) => t.id !== id && same(t.name, named))) throw new Error(t('There is a template called ;{name} already.', { name: named }))
  saveTemplates(all.map((t) => (t.id === id ? { ...t, name: named } : t)))
}

export const remove = (id) => saveTemplates(templates().filter((t) => t.id !== id))
