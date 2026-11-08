// How long a task's title and notes may be where its list is kept, checked in the window and again on the server
// before a task is sent. Google refuses longer ones; the other kinds of list have no limit Dispatch knows.

import { phrase } from '../text/i18n.ts'
import type { TaskList } from '../api/tasks.js'

const LONGEST: Partial<Record<TaskList['kind'], { title: number; notes: number }>> = { google: { title: 1024, notes: 8192 } }

/** Why a list of `kind` can't keep `fields`, as a `phrase` text with its values; null when it can. */
export function tooLong(kind: TaskList['kind'] | null, { title, notes }: { title?: string; notes?: string }): { text: string; values: Record<string, number> } | null {
  const longest = kind && LONGEST[kind]
  if (!longest) return null
  if (title && title.length > longest.title) return { text: phrase('A task’s name can be {n} characters long here.'), values: { n: longest.title } }
  if (notes && notes.length > longest.notes) return { text: phrase('A task’s notes can be {n} characters long here.'), values: { n: longest.notes } }
  return null
}
