import { language } from './i18n'
import { morning } from './morning'
import { weekStart } from './weekStart'
import * as typed from '../../server/text/typedTimes.ts'

const here = (): typed.Conventions => ({ language: language(), morning: morning(), weekStart: weekStart(), monthFirst: navigator.language === 'en-US' })

export const parse = (input: string, now?: Date) => typed.parse(input, here(), now)

export const read = (input: string, now?: Date, how?: { past?: boolean }) => typed.read(input, here(), now, how)

export const parseEvent = (input: string, now?: Date) => typed.parseEvent(input, here(), now)

export const parseTask = (input: string, now?: Date) => typed.parseTask(input, here(), now)

export const repeatOf = (input: string) => typed.repeatOf(input, here())
