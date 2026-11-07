// Notification sounds besides the system's: Settings → Notifications picks one for mail and one for reminders. The window
// plays it from sounds/ when picked; macOS notifications load it from the app's Resources, the only place they look
// (scripts/tones.mjs generates them). Names are English, marked with `phrase`.

import { phrase } from '../text/i18n.ts'

export const TONES: { id: string; name: string; file: string }[] = [
  { id: 'chime', name: phrase('Chime'), file: 'dispatch-chime.wav' },
  { id: 'pop', name: phrase('Pop'), file: 'dispatch-pop.wav' },
  { id: 'bell', name: phrase('Bell'), file: 'dispatch-bell.wav' },
  { id: 'drop', name: phrase('Drop'), file: 'dispatch-drop.wav' },
  { id: 'rise', name: phrase('Rise'), file: 'dispatch-rise.wav' },
]

/** The file for a tone ID; undefined for the system sound or an unknown ID. */
export const toneFile = (id: string | null | undefined): string | undefined => TONES.find((tone) => tone.id === id)?.file
