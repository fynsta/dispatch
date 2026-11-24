import { phrase } from '../text/i18n.ts'

export const TONES: { id: string; name: string; file: string }[] = [
  { id: 'chime', name: phrase('Chime'), file: 'dispatch-chime.wav' },
  { id: 'pop', name: phrase('Pop'), file: 'dispatch-pop.wav' },
  { id: 'bell', name: phrase('Bell'), file: 'dispatch-bell.wav' },
  { id: 'drop', name: phrase('Drop'), file: 'dispatch-drop.wav' },
  { id: 'rise', name: phrase('Rise'), file: 'dispatch-rise.wav' },
]

export const toneFile = (id: string | null | undefined): string | undefined => TONES.find((tone) => tone.id === id)?.file
