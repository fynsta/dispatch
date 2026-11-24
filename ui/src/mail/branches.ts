import type { Summary } from '../../../server/api/mail.js'

export function answeredBy(list: Summary[]) {
  const byMessageId = new Map(list.flatMap((m) => (m.messageId ? [[m.messageId, m] as const] : [])))
  const answers = new Map<string, Summary>()
  for (const m of list) {
    const parent = m.parents.findLast((id) => id !== m.messageId && byMessageId.has(id))
    if (!parent) continue
    let up: Summary | undefined = byMessageId.get(parent)
    for (let steps = 0; up && up.id !== m.id && steps <= list.length; steps++) up = answers.get(up.id)
    if (!up) answers.set(m.id, byMessageId.get(parent)!)
  }
  return answers
}

export function branches(list: Summary[]) {
  const answered = [...answeredBy(list).values()].map((m) => m.id)
  return new Set(answered).size < answered.length
}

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

export function tipsOf(list: Summary[]) {
  const sent = list.filter((m) => !m.draft)
  const answers = answeredBy(sent)
  const answered = new Set([...answers.values()].map((m) => m.id))
  return sent.filter((m) => answers.has(m.id) && !answered.has(m.id)).reverse()
}
