import { FOLDER_COLORS, type FolderColor } from '../../../server/mail/foldercolors.ts'
import { named, type Command } from '../components/Palette'
import { t } from '../i18n'
import type { Overlay } from './screen'

type Asking = {
  placeholder: string
  group: string
  label: (name: string) => Pick<Command, 'label' | 'shown'>
  onName: (name: string) => void
  initial?: string
  refused?: (name: string) => string | null
}

type SetOverlay = (overlay: Overlay) => void

export function askName(setOverlay: SetOverlay, { placeholder, group, label, onName, initial = '', refused = () => null }: Asking) {
  const typed = (name: string) => {
    const why = refused(name)
    return why === null ? { id: 'name', ...label(name), group, run: () => onName(name) } : why || null
  }
  setOverlay({ name: 'palette', commands: [], text: initial, placeholder, typed })
}

export const renamed = (old: string, name: string) => t('Renamed {old} to {name}', { old, name })

export function askRename(setOverlay: SetOverlay, old: string, group: string, rename: (name: string, done: string) => void, refused?: (name: string) => string | null) {
  askName(setOverlay, {
    placeholder: t('New name for {old}…', { old }),
    group,
    initial: old,
    label: (name) => named('Rename {old} to {name}', { old, name }),
    onName: (name) => rename(name, renamed(old, name)),
    refused,
  })
}

export const colorChoices = (name: string, pick: (chosen: FolderColor | null) => void) => ({
  placeholder: t('Color for {old}…', { old: name }),
  commands: [
    ...FOLDER_COLORS.map((c) => ({ id: `color:${c.color}`, label: t(c.name), group: '', swatch: c.shown, run: () => pick(c) })),
    { id: 'color:none', label: t('No color'), group: '', swatch: null, run: () => pick(null) },
  ],
})

export function askColorFor(setOverlay: SetOverlay, name: string, color: (chosen: FolderColor | null, done: string) => void) {
  setOverlay({ name: 'palette', ...colorChoices(name, (c) => color(c, c ? t('Colored {old}', { old: name }) : t('Took the color off {old}', { old: name }))) })
}
