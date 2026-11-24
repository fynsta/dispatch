import { phrase } from '../text/i18n.ts'
import type { TaskList } from '../api/tasks.js'

const LONGEST: Partial<Record<TaskList['kind'], { title: number; notes: number }>> = { google: { title: 1024, notes: 8192 } }

export function tooLong(kind: TaskList['kind'] | null, { title, notes }: { title?: string; notes?: string }): { text: string; values: Record<string, number> } | null {
  const longest = kind && LONGEST[kind]
  if (!longest) return null
  if (title && title.length > longest.title) return { text: phrase('A task’s name can be {n} characters long here.'), values: { n: longest.title } }
  if (notes && notes.length > longest.notes) return { text: phrase('A task’s notes can be {n} characters long here.'), values: { n: longest.notes } }
  return null
}
