/*
 * The notifications of new mail shown, by account and UID in the inbox, so that each is taken back once its message is
 * read or leaves the inbox, in Dispatch or anywhere else. Kept for two days at most: one older has gone from view anyway.
 */

const KEPT = 2 * 86_400_000
const shown = new Map()
const keyOf = (accountId, uid) => `${accountId}/${uid}`

/** Notes the messages of an account a notification was shown for. */
export function add(accountId, messages, now = Date.now()) {
  for (const [key, n] of shown) if (now - n.at > KEPT) shown.delete(key)
  for (const m of messages) shown.set(keyOf(accountId, m.uid), { accountId, uid: m.uid, at: now })
}

/**
 * Lets go of the notifications whose messages `done` says are read or gone ({ accountId, uid } → boolean), or that are
 * among `items` ({ accountId, folder, uid }), and answers with them, to take back.
 * @param {{ done?: (n: { accountId: string, uid: number, at: number }) => boolean, items?: { accountId: string, folder: string, uid: number | string }[] }} [which]
 */
export function withdraw({ done = () => false, items = [] } = {}) {
  const named = new Set(items.filter((i) => String(i.folder).toUpperCase() === 'INBOX').map((i) => keyOf(i.accountId, Number(i.uid))))
  const gone = []
  for (const [key, n] of shown) {
    if (!named.has(key) && !done(n)) continue
    shown.delete(key)
    gone.push({ accountId: n.accountId, uid: n.uid })
  }
  return gone
}

/** Forgets every notification, as tests start again. */
export const clear = () => shown.clear()
