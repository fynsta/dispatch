import { readData, writeData } from './files.ts'

// Preferences: { imagesFrom: [addresses and @domains whose mail loads remote images without asking],
// dismissedWarnings: [Message-IDs whose caution reasons the user dismissed permanently],
// trustedSenders: [addresses warned about only when unverifiable or forwarding a doubtful message],
// signatures: { [account id]: text }, snippets: [{ name, text }],
// folderColors: { [account id]: { [path]: color } } for hosts whose folders have none,
// gmailSignatures: { [signature key]: Markdown } the last known Gmail signatures, see identities.js }.
// A user-level (not machine-level) setting also goes in PORTABLE in settings-file.ts, so settings files carry it.
export const settings = () => readData('settings.json', {})
export const updateSettings = (changes: Record<string, unknown>) => writeData('settings.json', { ...settings(), ...changes })

/** Whether calendars are shown and fetched (Settings → Calendar and People): on unless turned off. */
export const calendarOn = () => settings().calendar !== false
/** Whether tasks are shown and fetched (Settings → Views): on unless turned off. */
export const tasksOn = () => settings().tasks !== false
