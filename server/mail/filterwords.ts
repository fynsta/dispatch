import { asksForFiles, clauses, tokens, type Token } from '../query.ts'
import type { Filter, FilterWhen } from '../api/mail.ts'

type Words = { t: (text: string, values?: Record<string, unknown>) => string; either: (items: string[]) => string }

export function describeFilter(
  { when, then }: { when: Filter['when'] & { senders?: string[] }; then: Filter['then'] & { spam?: boolean } },
  { t, either }: Words,
  folderName: (path: string) => string = (path) => path,
): string {
  const which = [
    when.from && t('from {who}', { who: when.from }),
    when.sender && t('from {who} only', { who: when.sender }),
    when.senders && t('from {who} only', { who: either(when.senders) }),
    when.to && t('to {who}', { who: when.to }),
    when.subject && t('subject “{words}”', { words: when.subject }),
    when.words && t('with “{words}”', { words: when.words }),
    when.search && t('matching “{search}”', { search: when.search }),
    when.unless && t('without “{words}”', { words: when.unless }),
    when.attachment && t('with attachments'),
  ].filter(Boolean)
  const does = [
    then.folder && t('move to {folder}', { folder: folderName(then.folder) }),
    then.label && t('label {label}', { label: folderName(then.label) }),
    then.archive && t('archive'),
    then.trash && t('delete'),
    then.spam && t('mark as spam'),
    then.read && t('mark read'),
    then.star && t('star'),
    then.forward && t('forward to {address}', { address: then.forward }),
  ].filter(Boolean)
  return t('Mail {which} → {does}', { which: which.join(', '), does: does.join(', ') })
}

const aboutArriving = ({ key, value }: Token) => key !== 'in' && !(key === 'has' && /^tasks?$/i.test(value)) && !(key === 'is' && /^(done|open)$/i.test(value))

export function filterOf(query: string, { whole = false } = {}): { when: FilterWhen; left: string[] } {
  return whole ? wholeFilterOf(query) : fieldsOf(query)
}

function wholeFilterOf(query: string) {
  const left = tokens(query).filter((token) => !aboutArriving(token)).map((token) => token.raw)
  const search = clauses(query)
    .map((group) => group.filter((token) => aboutArriving(token) && token.raw !== 'OR').map((token) => token.raw).join(' OR '))
    .filter(Boolean)
    .join(' ')
  return { when: search ? { search } : {}, left }
}

function fieldsOf(query: string) {
  const when: FilterWhen = {}
  const words: string[] = []
  const unless: string[] = []
  const left: string[] = []
  for (const { negated, key, value, raw } of tokens(query)) {
    if (negated && !key) unless.push(raw.slice(1))
    else if (negated || raw === 'OR') left.push(raw)
    else if (!key) words.push(raw)
    else if ((key === 'from' || key === 'to' || key === 'subject') && !when[key]) when[key] = value
    else if (key === 'has' && asksForFiles(value)) when.attachment = true
    else left.push(raw)
  }
  if (words.length) when.words = words.join(' ')
  if (unless.length) when.unless = unless.join(' ')
  return { when, left }
}

export function termOf(key: keyof FilterWhen, when: FilterWhen) {
  if (key === 'attachment') return 'has:attachment'
  if (key === 'words' || key === 'search') return String(when[key])
  if (key === 'unless') return tokens(String(when.unless)).map((token) => `-${token.raw}`).join(' ')
  return `${key}:${when[key]}`
}
