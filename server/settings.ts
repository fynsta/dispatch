import { readData, writeData } from './files.ts'
import { sectionOn, type SectionId } from './sections.ts'

// Preferences: { imagesFrom: [addresses and @domains whose mail loads remote images without asking],
// dismissedWarnings: [Message-IDs whose caution reasons the user dismissed permanently],
// trustedSenders: [addresses warned about only when unverifiable or forwarding a doubtful message],
// signatures: { [account id]: text }, snippets: [{ name, text }],
// folderColors: { [account id]: { [path]: color } } for hosts whose folders have none,
// gmailSignatures: { [signature key]: Markdown } the last known Gmail signatures, see identities.js }.
// A user-level (not machine-level) setting also goes in PORTABLE in settings-file.ts, so settings files carry it.
export const settings = () => readData('settings.json', {})
export const updateSettings = (changes: Record<string, unknown>) => writeData('settings.json', { ...settings(), ...changes })

/** Whether Settings → Sections has the section `id` on now. */
export const isOn = (id: SectionId) => sectionOn(settings(), id)
