import type { Settings } from '../api/settings.ts'

export const badgeOf = (badge: Settings['badge'], unread: number) => (!unread || badge === 'none' ? '' : badge === 'dot' ? '•' : String(unread))
