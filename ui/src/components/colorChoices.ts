import { FOLDER_COLORS, type FolderColor } from '../../../server/mail/foldercolors.ts'
import { t } from '../i18n'

export const colorChoices = (name: string, pick: (chosen: FolderColor | null) => void) => ({
  placeholder: t('Color for {old}…', { old: name }),
  commands: [
    ...FOLDER_COLORS.map((c) => ({ id: `color:${c.color}`, label: t(c.name), group: '', swatch: c.shown, run: () => pick(c) })),
    { id: 'color:none', label: t('No color'), group: '', swatch: null, run: () => pick(null) },
  ],
})
