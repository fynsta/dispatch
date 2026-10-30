import type { Person } from '../api/mail'

/** What a forward's header says of the mail it passes on. */
export type ForwardHeader = { from: Person; date: string; subject: string; to: Person[] }

export function mayForward(mail: string, subject?: string): boolean
export function personIn(value: string): Person
export function headerIn(lines: string[]): (ForwardHeader & { end: number }) | null
export function forwardInText(text: string, subject?: string): { note: string; header: ForwardHeader; text: string } | null
export function shownFirst(text: string, subject?: string): string
export function originOf(text: string, subject?: string): Person | null
export function wrapForwards(root: Element, subject: string, card: (header: ForwardHeader) => Element, depth?: number): boolean
