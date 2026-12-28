export type Anchor = { pm: number; at: number; len: number }

export function toOffset(anchors: Anchor[], pm: number, after = false) {
  let last: Anchor | undefined
  let found: number | undefined
  for (const a of anchors) {
    if (a.pm > pm) break
    if (pm <= a.pm + a.len) {
      found = a.at + pm - a.pm
      if (!after) return found
    }
    last = a
  }
  return found ?? (last ? last.at + last.len : (anchors[0]?.at ?? 0))
}

export function toPosition(anchors: Anchor[], at: number) {
  let last: Anchor | undefined
  for (const a of anchors) {
    if (a.at > at) break
    if (at <= a.at + a.len) return a.pm + at - a.at
    last = a
  }
  return last ? last.pm + last.len : (anchors[0]?.pm ?? 1)
}
