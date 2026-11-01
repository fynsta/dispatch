import { readData, writeData } from './files.ts'

// Preferences: { imagesFrom: [addresses, and @domains, whose mail shows remote images without asking],
// dismissedWarnings: [Message-IDs of messages whose reasons to be careful the user dismissed for good],
// trustedSenders: [addresses whose mail is warned of only where it couldn't be confirmed or forwards a doubtful message],
// signatures: { [account id]: text }, snippets: [{ name, text }],
// folderColors: { [account id]: { [path]: color } } for hosts whose folders have none,
// gmailSignatures: { [signature key]: Markdown } as Gmail last had each signature, see identities.js }. A setting about the
// user rather than this Mac goes in PORTABLE in settings-file.ts too, so a settings file takes it to another Mac.
export const settings = () => readData('settings.json', {})
export const updateSettings = (changes: Record<string, unknown>) => writeData('settings.json', { ...settings(), ...changes })
