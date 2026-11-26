import { phrase } from '../text/i18n.ts'

export const FOLDER_COLORS = [
  { color: '#fb4c2f', text: '#ffffff', shown: '#e03a22', outlook: 0, name: phrase('Red') },
  { color: '#ffad47', text: '#ffffff', shown: '#f08a00', outlook: 1, name: phrase('Orange') },
  { color: '#fad165', text: '#000000', shown: '#e5a800', outlook: 3, name: phrase('Yellow') },
  { color: '#16a766', text: '#ffffff', shown: '#0f9d58', outlook: 4, name: phrase('Green') },
  { color: '#2da2bb', text: '#ffffff', shown: '#1a8fa6', outlook: 5, name: phrase('Teal') },
  { color: '#4a86e8', text: '#ffffff', shown: '#2f6fe0', outlook: 7, name: phrase('Blue') },
  { color: '#a479e2', text: '#ffffff', shown: '#8a4fd6', outlook: 8, name: phrase('Purple') },
  { color: '#f691b3', text: '#ffffff', shown: '#e8548a', outlook: 9, name: phrase('Pink') },
  { color: '#999999', text: '#ffffff', shown: '#7a7a7a', outlook: 12, name: phrase('Gray') },
]

export type FolderColor = (typeof FOLDER_COLORS)[number]

export const folderColorOf = (color: unknown): FolderColor | undefined => FOLDER_COLORS.find((c) => c.color === color)

export const shownColor = (color?: string | null): string | undefined => (color ? (folderColorOf(color)?.shown ?? color) : undefined)
