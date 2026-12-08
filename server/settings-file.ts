import { calendarChoices, saveCalendarChoices } from './calendar/choices.ts'
import { listAccounts, updateAccount, type Account } from './accounts/accounts.ts'
import { localRules, saveLocalRules } from './mail/rules.ts'
import { saveTemplates, templates } from './mail/templates.ts'
import { settings, updateSettings } from './settings.ts'
import { t } from './text/words.ts'
import { addressKey } from './text/addresses.ts'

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
  'defaultSendingAccount',
  'undoSend',
  'feeds',
  'feedsBehind',
  'listOrder',
  'searchOrder',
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
const PLACEHOLDER = /\[account:[^\]]+\]/

export function exportSettings({ opml }: { opml: string }) {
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
  const idByEmail = new Map(accounts.map((account) => [addressKey(account.email), account.id]))
  const placeholderEmails = [...new Set(JSON.stringify(file).match(new RegExp(PLACEHOLDER, 'g')) ?? [])].map((placeholder) => placeholder.slice('[account:'.length, -1))
  const missing = [...new Set(placeholderEmails.map(addressKey).filter((email) => !idByEmail.has(email)))]
  let json = JSON.stringify(file)
  for (const email of placeholderEmails) {
    const id = idByEmail.get(addressKey(email))
    if (id) json = json.replaceAll(`[account:${email}]`, () => id)
  }
  const given = JSON.parse(json)
  const objectOf = (value: unknown): Record<string, any> => (value && typeof value === 'object' && !Array.isArray(value) ? value : {})
  const listOf = (value: unknown): any[] => (Array.isArray(value) ? value : [])
  const fileAccounts = listOf(given.accounts).filter((account) => account && typeof account === 'object')
  const fileSettings = objectOf(given.settings)
  const fileTemplates = listOf(given.templates).filter((template) => template && typeof template === 'object' && typeof template.name === 'string')
  const filters = objectOf(given.filters)
  const calendars = objectOf(given.calendars)
  const { feeds } = given

  const changes = Object.fromEntries(Object.entries(fileSettings).filter(([key]) => PORTABLE.includes(key)).map(([key, value]) => [key, prune(value)]))
  const ownBooking = settings().booking?.personal
  if (ownBooking && changes.booking && typeof changes.booking === 'object') changes.booking = { ...changes.booking, personal: ownBooking }
  updateSettings(changes)

  for (const { email, label, color, name } of fileAccounts) {
    const id = idByEmail.get(addressKey(email))
    if (id) updateAccount(id, { label, color, name })
  }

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
