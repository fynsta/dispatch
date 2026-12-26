import { randomUUID } from 'node:crypto'
import { readData, writeData } from '../files.ts'
import { parseRule, walls } from './recur.ts'

export type Habit = { id: string; title: string; minutes: number; repeat: string; from: string; at?: string; added?: string; done: string[] }

type Repeating = Pick<Habit, 'repeat' | 'from'>

const dayOf = (wall: number) => new Date(wall).toISOString().slice(0, 10)

const dueUntil = ({ repeat, from }: Repeating, day: string) => (from > day ? [] : [...walls(parseRule(repeat), Date.parse(from), Date.parse(day))].map(dayOf))

export const isDue = (habit: Repeating, day: string) => dueUntil(habit, day).at(-1) === day

export function streak(habit: Repeating & Pick<Habit, 'done'>, today: string) {
  const due = dueUntil(habit, today)
  if (due.at(-1) === today && !habit.done.includes(today)) due.pop()
  const missed = due.findLastIndex((day) => !habit.done.includes(day))
  return due.length - 1 - missed
}

export const habits = (): Habit[] => readData('habits.json', [])

const save = (kept: Habit[]) => writeData('habits.json', kept)

const changed = (id: string, change: (habit: Habit) => Habit) => save(habits().map((habit) => (habit.id === id ? change(habit) : habit)))

export function keepHabit(fields: Pick<Habit, 'title' | 'minutes' | 'repeat' | 'from' | 'at'>) {
  save([...habits().filter((habit) => habit.title !== fields.title), { id: randomUUID(), ...fields, done: [] }])
}

export const dropHabit = (id: string) => save(habits().filter((habit) => habit.id !== id))

export const addedOn = (id: string, day: string) => changed(id, (habit) => ({ ...habit, added: day }))

export function tickedOn(title: string, day: string, done: boolean) {
  const habit = habits().find((each) => each.title === title)
  if (habit) changed(habit.id, (each) => ({ ...each, done: done ? [...new Set([...each.done, day])] : each.done.filter((d) => d !== day) }))
}
