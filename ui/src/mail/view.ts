import { FEEDS } from '../../../server/mail/listed.ts'
import type { View as MailView } from '../../../server/api/mail.ts'
import type { SectionId } from '../../../server/sections.ts'

export type View = Omit<MailView, 'q'>

const CONTACTS = 'contacts'
export const PEOPLE: View = { account: CONTACTS }

export const sectionOf = (view: View): SectionId => (view.account === CONTACTS ? 'people' : view.account === FEEDS ? 'feeds' : 'mail')
