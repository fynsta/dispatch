
import type { Summary } from '../../../server/api/mail.js'

/*
 * Reply structure of a conversation, from the Message-IDs each message names in References and In-Reply-To
 * (`parents`, ending with the one it answers). A reply attaches to the nearest named parent that is present, so a
 * conversation with some messages elsewhere (the inbox without Sent, say) still forms a tree.
 */

/** Maps each message ID in `list` to the message it answers; first messages and ones whose parents are all missing have no entry. */
export function answeredBy(list: Summary[]) {
  const byMessageId = new Map(list.flatMap((m) => (m.messageId ? [[m.messageId, m] as const] : [])))
  const answers = new Map<string, Summary>()
  for (const m of list) {
    const parent = m.parents.findLast((id) => id !== m.messageId && byMessageId.has(id))
    if (!parent) continue
    // A message naming a later message as parent, or sharing a Message-ID with another, would be its own ancestor and
    // end up in no tree; the link that closes such a loop is skipped.
    let up: Summary | undefined = byMessageId.get(parent)
    for (let steps = 0; up && up.id !== m.id && steps <= list.length; steps++) up = answers.get(up.id)
    if (!up) answers.set(m.id, byMessageId.get(parent)!)
  }
  return answers
}

/** Whether the conversation branches, i.e. some message has more than one reply. */
export function branches(list: Summary[]) {
  const answered = [...answeredBy(list).values()].map((m) => m.id)
  return new Set(answered).size < answered.length
}

/**
 * Flattens the conversation (`list`, oldest first) into depth-first tree order with each message's depth; replies
 * follow their parent oldest first, and a message answering none that is present starts its own tree.
 */
export function asTree(list: Summary[]) {
  const answers = answeredBy(list)
  const replies = Map.groupBy(
    list.filter((m) => answers.has(m.id)),
    (m) => answers.get(m.id)!.id,
  )
  const tree: { message: Summary; depth: number }[] = []
  const add = (message: Summary, depth: number) => {
    tree.push({ message, depth })
    for (const reply of replies.get(message.id) ?? []) add(reply, depth + 1)
  }
  for (const m of list) if (!answers.has(m.id)) add(m, 0)
  return tree
}

/**
 * Lane number per message ID (`list` oldest first): a reply stays in its parent's lane unless the parent already has
 * a reply, in which case it starts the next new lane.
 */
export function lanesOf(list: Summary[]) {
  const answers = answeredBy(list)
  const lanes = new Map<string, number>()
  const answered = new Set<string>()
  let next = 1
  for (const m of list) {
    const parent = answers.get(m.id)
    const lane = parent && !answered.has(parent.id) ? (lanes.get(parent.id) ?? 0) : parent ? next++ : 0
    if (parent) answered.add(parent.id)
    lanes.set(m.id, lane)
  }
  return lanes
}

/** The newest message of each branch (replies nothing answers), newest first; `list` is oldest first. */
export function tipsOf(list: Summary[]) {
  // A draft's parent still counts as the tip of its branch.
  const sent = list.filter((m) => !m.draft)
  const answers = answeredBy(sent)
  const answered = new Set([...answers.values()].map((m) => m.id))
  return sent.filter((m) => answers.has(m.id) && !answered.has(m.id)).reverse()
}
