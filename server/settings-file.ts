import { calendarChoices, saveCalendarChoices } from './calendar/choices.ts'
import { listAccounts, updateAccount } from './accounts/accounts.ts'
import { localRules, saveLocalRules } from './mail/rules.ts'
import { saveTemplates, templates } from './mail/templates.ts'
import { settings, updateSettings } from './settings.ts'
import { t } from './words.ts'

type Account = import('./accounts/accounts.ts').Account

/*
 * Settings to take to another Mac, as a file: Settings → Advanced → Export settings and Import settings. The file holds
 * what is about the user, not this Mac: the settings in `PORTABLE`, the templates, Dispatch's own filters, the calendars as
 * they are kept, each account's label, colour and name, and the feeds followed, as OPML. Never a password, key or sign-in,
 * so it is safe to keep; nor what belongs to this Mac, such as the panels' sizes, Spotlight or how long mail is kept.
 *
 * Settings name accounts by their IDs, which another Mac gives its own. The file names them by address in their place,
 * `[account:<address>]`, and importing names them by the ID of the account with that address here. What is of an account
 * that isn't here is left out, and the import says which, to add and import again.
 */

/** The settings that travel. A new setting about the user, rather than this Mac, goes here. */
export const PORTABLE = [
  'imagesFrom',
  'dismissedWarnings',
  'trustedSenders',
  'linkSafety',
  'signatures',
  'identities',
  'snippets',
  'language',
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
  'peopleZones',
  'tasks',
  'people',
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
// Brackets, which no address has, end it where an ID runs on, as a calendar's does (`<account id>:<hash>`).
const PLACEHOLDER = /\[account:[^\]]+\]/

/** The file's content, with `opml` the feeds followed. */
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
 * Takes the settings of a file `exportSettings` made: they replace this Mac's, the file's templates and filters are added,
 * one of the same name or account replaced, and its calendars' names, colours and hidden ones are added to these.
 * Returns what came, with `missing` the addresses of accounts the file has and this Mac doesn't, and `opml` the feeds to
 * follow.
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
  const here = new Map(accounts.map((a) => [a.email.toLowerCase(), a.id]))
  const named = [...new Set(JSON.stringify(file).match(new RegExp(PLACEHOLDER, 'g')) ?? [])].map((p) => p.slice('[account:'.length, -1))
  const missing = [...new Set(named.map((email) => email.toLowerCase()).filter((email) => !here.has(email)))]
  let json = JSON.stringify(file)
  for (const email of named) {
    const id = here.get(email.toLowerCase())
    if (id) json = json.replaceAll(`[account:${email}]`, () => id)
  }
  const given = JSON.parse(json)
  // A file written or mended by hand may hold the wrong kind of thing anywhere: what is not of the kind is left out, before anything is taken.
  const objectOf = (value: unknown): Record<string, any> => (value && typeof value === 'object' && !Array.isArray(value) ? value : {})
  const listOf = (value: unknown): any[] => (Array.isArray(value) ? value : [])
  const theirs = listOf(given.accounts).filter((a) => a && typeof a === 'object')
  const brought = objectOf(given.settings)
  const kept = listOf(given.templates).filter((x) => x && typeof x === 'object' && typeof x.name === 'string')
  const filters = objectOf(given.filters)
  const calendars = objectOf(given.calendars)
  const { feeds } = given

  const changes = Object.fromEntries(Object.entries(brought).filter(([key]) => PORTABLE.includes(key)).map(([key, value]) => [key, prune(value)]))
  // The link people were given is this Mac's, and whether it is open: the file's booking settings come, its link doesn't
  // replace one that is here. Without one, as on a new Mac, the file's is taken, so the link goes on working.
  const mine = settings().booking?.personal
  if (mine && changes.booking && typeof changes.booking === 'object') changes.booking = { ...changes.booking, personal: mine }
  updateSettings(changes)

  for (const { email, label, color, name } of theirs) {
    const id = here.get(String(email).toLowerCase())
    if (id) updateAccount(id, { label, color, name })
  }

  // A template from an account not here is kept, sent from the account the composer starts with.
  const fresh = kept.map((t) => (unmatched(t.accountId) ? (({ accountId: _, from: __, ...rest }) => rest)(t) : t))
  const names = new Set(fresh.map((t) => t.name.toLowerCase()))
  saveTemplates([...templates().filter((t) => !names.has(t.name.toLowerCase())), ...fresh])

  saveLocalRules({ ...localRules(), ...prune(filters) })

  const choices = prune(calendars)
  const now = calendarChoices()
  const urls = new Set(now.subscriptions.map((s) => s.url))
  saveCalendarChoices({
    subscriptions: [...now.subscriptions, ...listOf(choices.subscriptions).filter((s) => s && typeof s.url === 'string' && !urls.has(s.url))],
    names: { ...now.names, ...objectOf(choices.names) },
    colors: { ...now.colors, ...objectOf(choices.colors) },
    hidden: [...new Set([...now.hidden, ...listOf(choices.hidden)])],
  })

  return { settings: Object.keys(changes).length, templates: fresh.length, missing, opml: typeof feeds === 'string' ? feeds : '' }
}

const unmatched = (value: unknown) => typeof value === 'string' && PLACEHOLDER.test(value)

/** `value` without what is of an account that isn't here: entries named by it, items naming it, fields that are it. */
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
