import { randomUUID } from 'node:crypto'
import { readData, writeData } from '../files.ts'
import { t } from '../words.ts'

/*
 * Templates in templates.json: { id, name, accountId?, from?, to, cc, bcc, subject, text, attachments }. A template is a
 * saved message to start new ones from (recipients, subject, text, files including inline images by `cid`, and the
 * sending account and address). Its name is one word, typed after `;` in the composer like a snippet's.
 */

export type Template = import('../api/compose.js').Template
export type TemplateInfo = import('../api/compose.js').TemplateInfo

export const templates = (): Template[] => readData('templates.json', [])
export const saveTemplates = (list: Template[]) => writeData('templates.json', list)

/** Normalizes a name to one word without the leading `;`. */
export const nameOf = (name: unknown) => String(name ?? '').trim().replace(/^;+/, '').replace(/\s+/g, '-')

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** Every template with attachment metadata only (name, type, size), without file contents. */
export const list = (): TemplateInfo[] =>
  templates().map(({ attachments, ...t }) => ({ ...t, attachments: attachments.map(({ content, ...file }) => file) }))

/** A template including file contents, or undefined. */
export const get = (id: string) => templates().find((t) => t.id === id)

/** Saves `draft` as the template `name`, replacing any with that name; returns it as `list` does. */
export function save(name: string, draft: Partial<import('../api/compose.js').Draft>) {
  const named = nameOf(name)
  if (!named) throw new Error(t('A template needs a name.'))
  const all = templates()
  const before = all.find((t) => sameName(t.name, named))
  const template: Template = {
    id: before?.id ?? randomUUID(),
    name: named,
    ...(draft.accountId && { accountId: draft.accountId }),
    ...(draft.from && { from: draft.from }),
    ...(Object.fromEntries((['to', 'cc', 'bcc', 'subject', 'text'] as const).map((field) => [field, String(draft[field] ?? '')])) as Pick<Template, 'to' | 'cc' | 'bcc' | 'subject' | 'text'>),
    attachments: (draft.attachments ?? []).map(({ filename, contentType, size, content, cid }) => ({ filename, contentType, size, content, ...(cid && { cid }) })),
  }
  saveTemplates(before ? all.map((t) => (t === before ? template : t)) : [...all, template])
  return list().find((t) => t.id === template.id) as TemplateInfo
}

/** Renames a template; throws if another template already has the name. */
export function rename(id: string, name: string) {
  const named = nameOf(name)
  const all = templates()
  if (!named) throw new Error(t('A template needs a name.'))
  if (all.some((t) => t.id !== id && sameName(t.name, named))) throw new Error(t('There is a template called ;{name} already.', { name: named }))
  saveTemplates(all.map((t) => (t.id === id ? { ...t, name: named } : t)))
}

export const remove = (id: string) => saveTemplates(templates().filter((t) => t.id !== id))
