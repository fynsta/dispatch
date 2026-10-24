/*
 * Settings → Notifications and the Dock, kept in settings.json as `notifications` ({ on, sound, from, left }) and `badge`.
 * Notifications are on, with a sound, for everyone's mail in every account, unless set otherwise.
 */

import { splitOf } from './splits.js'

/**
 * The new messages of an account that notify, and whether with a sound: none when notifications are off or the account
 * is `left` out, and with `from` 'people' only those from someone the user has written to, by the addresses `writtenTo` gives.
 * Mail a split of the inbox takes notifies only when the split is set to (see splits.js), and says which, as `split`, so
 * that clicking it opens it there; `own` is the account's addresses, which `me` in a split means.
 */
export function toNotify({ notifications = {}, searches }, account, messages, writtenTo, own = []) {
  if (notifications.on === false || notifications.left?.includes(account.id)) return { messages: [], sound: false }
  const known = notifications.from === 'people' ? writtenTo() : null
  const split = (m) => splitOf(searches, account.id, m, undefined, own)
  return {
    messages: messages
      .filter((m) => !known || known.has(m.from?.address?.toLowerCase()))
      .map((m) => ({ m, split: split(m) }))
      .filter(({ split }) => !split || split.notify)
      .map(({ m, split }) => (split ? { ...m, split: split.id } : m)),
    sound: notifications.sound !== false,
  }
}

/** What the Dock shows of the unread mail in the inboxes: the count, unless `badge` is 'dot' or 'none'. */
export const badgeOf = ({ badge }, unread) => (!unread || badge === 'none' ? '' : badge === 'dot' ? '•' : String(unread))
