import { PAGE_COLORS } from '../../../server/colors.ts'

export const MAIL_COLOURS = {
  light: { ink: '#192127', page: PAGE_COLORS.light, link: '#245acb', line: '#e2e7eb', muted: '#525e66' },
  dark: { ink: '#e6ebee', page: PAGE_COLORS.dark, link: '#8cadf8', line: '#283038', muted: '#a3aeb5' },
}

export const quoteStyle = ({ line, muted }: (typeof MAIL_COLOURS)['light']) => `blockquote { margin: 0 0 0 .5em; padding-left: 1em; border-left: 2px solid ${line}; color: ${muted}; }`
