import { calendarChoices, saveCalendarChoices } from './calendar/choices.ts'
import { listAccounts, updateAccount, type Account } from './accounts/accounts.ts'
import { localRules, saveLocalRules } from './mail/rules.ts'
import { saveTemplates, templates } from './mail/templates.ts'
import { settings, updateSettings } from './settings.ts'
import { t } from './text/words.ts'

/*
 * Settings → Advanced → Export settings / Import settings: a file to move settings to another Mac. It holds user-level
 * data, not machine-level: the settings in `PORTABLE`, templates, Dispatch's own filters, calendar choices, each account's
 * label, colour and name, and the followed feeds as OPML. It never holds a password, key or sign-in, so it is safe to
 * keep, nor machine-specific settings such as panel sizes, Spotlight or mail retention.
 *
 * Settings refer to accounts by ID, which differs per Mac. The file uses `[account:<address>]` instead, and import maps
 * the address to the local account's ID. Data for accounts that aren't present is skipped and the import reports them, so
 * the user can add the account and import again.
 */

/** The settings that travel. Add new user-level (not machine-level) settings here. */
export const PORTABLE = [
  'images',
  'imagesFrom',
  'dismissedWarnings',
  'trustedSenders',
  'linkSafety',
  'signatures',
  'identities',
  'snippets',
  'language',
  'untranslated',
  'alwaysTranslated',
  'translator',
  'sidebar',
  'person',
  'peopleOrder',
  'markRead',
  'receipts',
  'answerDone',
  'badge',
  'notifications',
  'spellcheck',
  'nudges',
  'undoSend',
  'feeds',
  'feedsBehind',
  'listOrder',
  'feedOrder',
  'feedClick',
  'calendar',
  'calendarTasksHidden',
  'calendarDoneHidden',
  'calendarDeclinedHidden',
  'calendarZone',
  'weekStart',
  'peopleZones',
  'tasks',
  'people',
  'sectionOrder',
  'blocked',
  'appearance',
  'keys',
  'searches',
  'splitsShown',
  'folderColors',
  'booking',
  'toursTaken',
]

const KIND = 'dispatch-settings'
const VERSION = 1
// The brackets, which no address contains, end the placeholder where an ID continues (a calendar's is `<account id>:<hash>`).
const PLACEHOLDER = /\[account:[^\]]+\]/

/** The file's content; `opml` is the followed feeds. */
export function exportSettings({ opml = '' } = {}) {
  const accounts: Account[] = listAccounts()
  const kept = settings()
  const file = {
    kind: KIND,
    version: VERSION,
    exported: new Date().toISOString(),
    accounts: accounts.map(({ email, label, color, name }) => ({ email, ...(label && { label }), ...(color && { color }), ...(name && { name }) })),
    settings: Object.fromEntries(PORTABLE.filter((key) => kept[key] !== undefined).map((key) => [key, kept[key]])),
    templates: templates(),
    filters: localRules(),
    calendars: calendarChoices(),
    ...(opml && { feeds: opml }),
  }
  let text = JSON.stringify(file, null, 2)
  for (const account of accounts) text = text.replaceAll(account.id, () => `[account:${account.email}]`)
  return text
}

/**
 * Imports a file made by `exportSettings`: its settings replace this Mac's; its templates and filters are added (same
 * name or account replaces); its calendar names, colours and hidden calendars are merged. Returns counts, `missing` (the
 * addresses of accounts in the file that this Mac lacks) and `opml` (the feeds to follow).
 */
export function importSettings(text: string) {
  let file
  try {
    file = JSON.parse(text)
  } catch {
    throw new Error(t('This isn’t a settings file Dispatch exported.'))
  }
  if (file?.kind !== KIND) throw new Error(t('This isn’t a settings file Dispatch exported.'))
  if (file.version > VERSION) throw new Error(t('This file is from a newer Dispatch. Update Dispatch to import it.'))

  const accounts: Account[] = listAccounts()
  const idByEmail = new Map(accounts.map((account) => [account.email.toLowerCase(), account.id]))
  const placeholderEmails = [...new Set(JSON.stringify(file).match(new RegExp(PLACEHOLDER, 'g')) ?? [])].map((placeholder) => placeholder.slice('[account:'.length, -1))
  const missing = [...new Set(placeholderEmails.map((email) => email.toLowerCase()).filter((email) => !idByEmail.has(email)))]
  let json = JSON.stringify(file)
  for (const email of placeholderEmails) {
    const id = idByEmail.get(email.toLowerCase())
    if (id) json = json.replaceAll(`[account:${email}]`, () => id)
  }
  const given = JSON.parse(json)
  // A hand-edited file may hold the wrong type anywhere; anything of the wrong type is dropped before anything is applied.
  const objectOf = (value: unknown): Record<string, any> => (value && typeof value === 'object' && !Array.isArray(value) ? value : {})
  const listOf = (value: unknown): any[] => (Array.isArray(value) ? value : [])
  const fileAccounts = listOf(given.accounts).filter((account) => account && typeof account === 'object')
  const fileSettings = objectOf(given.settings)
  const fileTemplates = listOf(given.templates).filter((template) => template && typeof template === 'object' && typeof template.name === 'string')
  const filters = objectOf(given.filters)
  const calendars = objectOf(given.calendars)
  const { feeds } = given

  const changes = Object.fromEntries(Object.entries(fileSettings).filter(([key]) => PORTABLE.includes(key)).map(([key, value]) => [key, prune(value)]))
  // The booking link already given to people belongs to this Mac: the file's booking settings are imported but its link
  // doesn't replace an existing one. Without one (a new Mac) the file's link is taken so it keeps working.
  const ownBooking = settings().booking?.personal
  if (ownBooking && changes.booking && typeof changes.booking === 'object') changes.booking = { ...changes.booking, personal: ownBooking }
  updateSettings(changes)

  for (const { email, label, color, name } of fileAccounts) {
    const id = idByEmail.get(String(email).toLowerCase())
    if (id) updateAccount(id, { label, color, name })
  }

  // A template from an account that isn't here is kept, without its account, so it uses the composer's starting account.
  const imported = fileTemplates.map((template) => (unmatched(template.accountId) ? (({ accountId: _, from: __, ...rest }) => rest)(template) : template))
  const importedNames = new Set(imported.map((template) => template.name.toLowerCase()))
  saveTemplates([...templates().filter((template) => !importedNames.has(template.name.toLowerCase())), ...imported])

  saveLocalRules({ ...localRules(), ...prune(filters) })

  const choices = prune(calendars)
  const current = calendarChoices()
  const urls = new Set(current.subscriptions.map((subscription) => subscription.url))
  saveCalendarChoices({
    subscriptions: [...current.subscriptions, ...listOf(choices.subscriptions).filter((subscription) => subscription && typeof subscription.url === 'string' && !urls.has(subscription.url))],
    names: { ...current.names, ...objectOf(choices.names) },
    colors: { ...current.colors, ...objectOf(choices.colors) },
    hidden: [...new Set([...current.hidden, ...listOf(choices.hidden)])],
  })

  return { settings: Object.keys(changes).length, templates: imported.length, missing, opml: typeof feeds === 'string' ? feeds : '' }
}

const unmatched = (value: unknown) => typeof value === 'string' && PLACEHOLDER.test(value)

/** `value` without anything belonging to an account that isn't here: keys, array items and fields containing its placeholder. */
function prune(value: any): any {
  if (Array.isArray(value)) return value.filter((item) => !JSON.stringify(item ?? null).match(PLACEHOLDER)).map(prune)
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key, item]) => !PLACEHOLDER.test(key) && !unmatched(item))
        .map(([key, item]) => [key, prune(item)]),
    )
  return value
}
