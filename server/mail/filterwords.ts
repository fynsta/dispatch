// A filter in words, as Settings lists it and as Outlook names a rule Dispatch made. The words are English; each side
// says them through its own `t`, which it passes in.

import type { Filter } from '../api/mail.js'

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
