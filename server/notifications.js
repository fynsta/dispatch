/*
 * Settings → Notifications and the Dock, kept in settings.json as `notifications` ({ on, sound, from, left }) and `badge`.
 * Notifications are on, with a sound, for everyone's mail in every account, unless set otherwise.
 */

/**
 * The new messages of an account that notify, and whether with a sound: none when notifications are off or the account
 * is `left` out, and with `from` 'people' only those from someone the user has written to, by the addresses `writtenTo` gives.
 */
export function toNotify({ notifications = {} }, account, messages, writtenTo) {
  if (notifications.on === false || notifications.left?.includes(account.id)) return { messages: [], sound: false }
  const known = notifications.from === 'people' ? writtenTo() : null
  return {
    messages: known ? messages.filter((m) => known.has(m.from?.address?.toLowerCase())) : messages,
    sound: notifications.sound !== false,
  }
}

/** What the Dock shows of the unread mail in the inboxes: the count, unless `badge` is 'dot' or 'none'. */
export const badgeOf = ({ badge }, unread) => (!unread || badge === 'none' ? '' : badge === 'dot' ? '•' : String(unread))
