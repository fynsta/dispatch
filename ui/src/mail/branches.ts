import type { Summary } from '../api'

/**
 * How the messages of a conversation answer each other, by the Message-IDs each names in References and In-Reply-To
 * (`parents`, the one it answers last). A reply answers the nearest of them that is there, so a conversation with some
 * of its messages elsewhere, as the inbox has it without Sent, still hangs together.
 */

/** What each message answers, of `list`, by its ID: none for the first, or one whose messages answered are all elsewhere. */
export function answeredBy(list: Summary[]) {
  const byMessageId = new Map(list.flatMap((m) => (m.messageId ? [[m.messageId, m] as const] : [])))
  const answers = new Map<string, Summary>()
  for (const m of list) {
    const parent = m.parents.findLast((id) => id !== m.messageId && byMessageId.has(id))
    if (!parent) continue
    // Mail that names a later message as its parent, or whose Message-ID another has, would answer itself through the
    // others and be in no tree: the link that closes such a loop is left out.
    let up: Summary | undefined = byMessageId.get(parent)
    for (let steps = 0; up && up.id !== m.id && steps <= list.length; steps++) up = answers.get(up.id)
    if (!up) answers.set(m.id, byMessageId.get(parent)!)
  }
  return answers
}

/** Whether a conversation branches: some message is answered more than once. */
export function branches(list: Summary[]) {
  const answered = [...answeredBy(list).values()].map((m) => m.id)
  return new Set(answered).size < answered.length
}

/**
 * The messages as a tree, `list` oldest first: each with the replies to it below it, oldest first, and how deep it is;
 * a message answering none that is there starts a tree of its own, in the order they came.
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
 * Which lane each message is in, by its ID, `list` oldest first: a reply keeps to the lane of the message it answers,
 * unless that has been answered already, when it starts a lane of its own, the next.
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

/** The newest message of each branch, `list` oldest first: those nothing there answers, newest first. */
export function tipsOf(list: Summary[]) {
  // A draft answers a message without ending its branch: that message is still the newest of it.
  const sent = list.filter((m) => !m.draft)
  const answered = new Set([...answeredBy(sent).values()].map((m) => m.id))
  return sent.filter((m) => !answered.has(m.id)).reverse()
}
