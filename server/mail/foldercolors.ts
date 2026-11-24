import { phrase } from '../text/i18n.ts'

export const FOLDER_COLORS = [
  { color: '#fb4c2f', text: '#ffffff', shown: '#e03a22', name: phrase('Red') },
  { color: '#ffad47', text: '#ffffff', shown: '#f08a00', name: phrase('Orange') },
  { color: '#fad165', text: '#000000', shown: '#e5a800', name: phrase('Yellow') },
  { color: '#16a766', text: '#ffffff', shown: '#0f9d58', name: phrase('Green') },
  { color: '#2da2bb', text: '#ffffff', shown: '#1a8fa6', name: phrase('Teal') },
  { color: '#4a86e8', text: '#ffffff', shown: '#2f6fe0', name: phrase('Blue') },
  { color: '#a479e2', text: '#ffffff', shown: '#8a4fd6', name: phrase('Purple') },
  { color: '#f691b3', text: '#ffffff', shown: '#e8548a', name: phrase('Pink') },
  { color: '#999999', text: '#ffffff', shown: '#7a7a7a', name: phrase('Gray') },
]

export type FolderColor = (typeof FOLDER_COLORS)[number]

export const folderColorOf = (color: unknown): FolderColor | undefined => FOLDER_COLORS.find((c) => c.color === color)

export const shownColor = (color?: string): string | undefined => (color ? (folderColorOf(color)?.shown ?? color) : undefined)
