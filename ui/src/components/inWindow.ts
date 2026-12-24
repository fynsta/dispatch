import type { MouseEvent } from 'react'
import { t } from '../i18n'
import { commandHeld } from '../keys'
import type { Command } from './Palette'

export const openHereOrInWindow = (e: MouseEvent, here: () => void, inWindow: (() => void) | undefined) => (commandHeld(e) && inWindow ? inWindow() : here())

export const windowItem = (run: (() => void) | undefined, group = ''): Command[] => (run ? [{ id: 'menu:window', label: t('Open in a new window'), group, run }] : [])
