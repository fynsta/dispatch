// The sounds notifications can make beside the system's own: Settings → Notifications picks one for mail and one for
// reminders, the window plays it from sounds/ as it is picked, and the Mac's notifications find it in the app's
// Resources, the only place they look (scripts/tones.mjs makes them). Their names are English, marked with `phrase`.

const phrase = (text) => text

export const TONES = [
  { id: 'chime', name: phrase('Chime'), file: 'dispatch-chime.wav' },
  { id: 'pop', name: phrase('Pop'), file: 'dispatch-pop.wav' },
  { id: 'bell', name: phrase('Bell'), file: 'dispatch-bell.wav' },
  { id: 'drop', name: phrase('Drop'), file: 'dispatch-drop.wav' },
  { id: 'rise', name: phrase('Rise'), file: 'dispatch-rise.wav' },
]

/** The file of a tone by its ID; undefined for the system's sound, or one no longer made. */
export const toneFile = (id) => TONES.find((tone) => tone.id === id)?.file
