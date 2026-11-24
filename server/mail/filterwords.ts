// A filter in words, as Settings lists it and as Outlook names a rule Dispatch made, and a search read as a filter.
// The words are English; each side says them through its own `t`, which it passes in.

import { tokens } from '../query.ts'
import type { Filter, FilterWhen } from '../api/mail.js'

type Said = (text: string, values?: Record<string, unknown>) => string

/** What a filter does, in words said with `t`; `folderName` names the folder it moves mail to by its path. */
export function describeFilter(
  { when, then }: { when: Filter['when'] & { senders?: string[] }; then: Filter['then'] & { spam?: boolean } },
  t: Said,
  folderName: (path: string) => string = (path) => path,
): string {
  const which = [
    when.from && t('from {who}', { who: when.from }),
    when.sender && t('from {who} only', { who: when.sender }),
    when.senders && t('from {who} only', { who: when.senders.join(', ') }),
    when.to && t('to {who}', { who: when.to }),
    when.subject && t('subject “{words}”', { words: when.subject }),
    when.words && t('with “{words}”', { words: when.words }),
    when.attachment && t('with attachments'),
  ].filter(Boolean)
  const does = [
    then.folder && t('move to {folder}', { folder: folderName(then.folder) }),
    then.archive && t('archive'),
    then.trash && t('delete'),
    then.spam && t('mark as spam'),
    then.read && t('mark read'),
    then.star && t('star'),
  ].filter(Boolean)
  return t('Mail {which} → {does}', { which: which.join(', '), does: does.join(', ') })
}

/**
 * Converts a search into filter conditions: from:, to:, subject:, has:attachment and plain words. Terms a filter
 * can't express (is:unread, before:, -, OR, in:, …) are returned in `left` so the user can be told.
 */
export function filterOf(query: string): { when: FilterWhen; left: string[] } {
  const when: FilterWhen = {}
  const words: string[] = []
  const left: string[] = []
  for (const { negated, key, value, raw } of tokens(query)) {
    if (negated || raw === 'OR') left.push(raw)
    else if (!key) words.push(raw)
    else if ((key === 'from' || key === 'to' || key === 'subject') && !when[key]) when[key] = value
    else if (key === 'has' && /^attachments?$/i.test(value)) when.attachment = true
    else left.push(raw)
  }
  if (words.length) when.words = words.join(' ')
  return { when, left }
}

/** The search term a filter's condition `key` came from, as `filterOf` reads it. */
export const termOf = (key: keyof FilterWhen, when: FilterWhen) => (key === 'attachment' ? 'has:attachment' : key === 'words' ? String(when.words) : `${key}:${when[key]}`)
