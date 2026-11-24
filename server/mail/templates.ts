import { randomUUID } from 'node:crypto'
import { readData, writeData } from '../files.ts'
import { snippetName } from './snippetnames.ts'
import { t } from '../text/words.ts'
import { sameName } from '../text/fold.ts'
import type { Draft, Template, TemplateInfo } from '../api/compose.js'

export const templates = (): Template[] => readData('templates.json', [])
export const saveTemplates = (list: Template[]) => writeData('templates.json', list)

function nameOf(name: unknown) {
  const named = snippetName(name)
  if (!named) throw new Error(t('A template needs a name.'))
  return named
}

export const list = (): TemplateInfo[] =>
  templates().map(({ attachments, ...t }) => ({ ...t, attachments: attachments.map(({ content, ...file }) => file) }))

export const get = (id: string) => templates().find((t) => t.id === id)

export function save(name: string, draft: Partial<Draft>) {
  const named = nameOf(name)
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

export function rename(id: string, name: string) {
  const named = nameOf(name)
  const all = templates()
  if (all.some((t) => t.id !== id && sameName(t.name, named))) throw new Error(t('There is a template called ;{name} already.', { name: named }))
  saveTemplates(all.map((t) => (t.id === id ? { ...t, name: named } : t)))
}

export const remove = (id: string) => saveTemplates(templates().filter((t) => t.id !== id))
