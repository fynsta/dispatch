import { randomUUID } from 'node:crypto'
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import * as log from '../log.js'
import { dataDir, secrets } from '../platform.js'
import { t } from '../words.js'

// An account: { id, kind: 'google' | 'microsoft' | 'password', name, email, username, imap: { host, port }, smtp: { host, port } },
// once its calendars show, calendar: { url } where they come from (see caldav.js and gcal.js), and once a Google or
// Microsoft account's tasks show, tasks: true (an IMAP account's come with its calendars; see tasks.js); each null (tasks
// false) once stopped or, for an IMAP account, not found, and an IMAP account's contacts: null once removed or not found,
// and as set in Dispatch, its label (what Dispatch calls it, else its address or domain) and color (a hue, else one from its ID).
// Its password or OAuth refresh token is stored apart, encrypted with a key macOS keeps in the Keychain.
const file = (name) => join(dataDir(), name)

/** A secret sealed with the platform's key, in base64, as the files keep it; and opened again. */
const seal = (text) => secrets().encryptString(text).toString('base64')
const unseal = (sealed) => secrets().decryptString(Buffer.from(sealed, 'base64'))

/**
 * A file of the app data, parsed; `fallback` when there is none yet. One that does not parse is moved aside, to
 * `<name>.broken-<time>`, so that the next write, starting from the fallback, does not take the only copy of what was in
 * it; any other failure to read it throws, rather than passing for an empty store that a write would then make so.
 */
function read(name, fallback) {
  let text
  try {
    text = readFileSync(file(name), 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return fallback
    throw error
  }
  try {
    return JSON.parse(text)
  } catch {
    const kept = `${name}.broken-${new Date().toISOString().replace(/[:.]/g, '-')}`
    try {
      renameSync(file(name), file(kept))
      log.warn('accounts: a file did not read, and is kept aside', { file: name, kept })
    } catch (error) {
      // Not kept aside, writing over it would lose it: better to fail than to start empty.
      log.error('accounts: a file did not read, nor could it be kept aside', { file: name, error })
      throw error
    }
    return fallback
  }
}

/** Writes a file of the app data whole or not at all: to another file beside it, the user's alone, then renamed over it. */
function write(name, value) {
  mkdirSync(dataDir(), { recursive: true })
  const temporary = file(`.${name}.${process.pid}.${randomUUID()}.tmp`)
  const fd = openSync(temporary, 'w', 0o600)
  try {
    writeSync(fd, JSON.stringify(value, null, 2))
    fsyncSync(fd)
  } catch (error) {
    closeSync(fd)
    unlinkSync(temporary)
    throw error
  }
  closeSync(fd)
  try {
    renameSync(temporary, file(name))
  } catch (error) {
    unlinkSync(temporary)
    throw error
  }
}

export const listAccounts = () => read('accounts.json', [])

export function getAccount(id) {
  const account = listAccounts().find((a) => a.id === id)
  if (!account) throw Object.assign(new Error(t('That account no longer exists.')), { code: 'NO_ACCOUNT' })
  return account
}

// Adding an address that is already set up replaces that account in its place, keeping its label and color, and its
// calendars, tasks and contacts, once they are shown or stopped.
export function saveAccount(account) {
  const accounts = listAccounts()
  const existing = accounts.find((a) => a.id === account.id || a.email === account.email)
  const saved = { label: existing?.label, color: existing?.color, calendar: existing?.calendar, tasks: existing?.tasks, contacts: existing?.contacts, ...account, id: existing?.id ?? account.id ?? randomUUID() }
  write('accounts.json', existing ? accounts.map((a) => (a === existing ? saved : a)) : [...accounts, saved])
  return saved
}

/**
 * Saves an account with its password or refresh token, sealed first: where nothing can seal it, as on Linux without a
 * keyring, no account is left without one. An account that signs in through another (`via`) has none.
 */
export function saveAccountWithSecret(account, secret) {
  const sealed = secret === undefined ? undefined : seal(secret)
  const saved = saveAccount(account)
  if (sealed !== undefined) write('secrets.json', { ...read('secrets.json', {}), [saved.id]: sealed })
  return saved
}

/** Changes what the user sets for an account in Dispatch: its label, color, and the name recipients see. */
export function updateAccount(id, { label, color, name }) {
  const account = getAccount(id)
  const changes = {
    ...(typeof label === 'string' && { label: label.trim() }),
    ...(typeof name === 'string' && { name: name.trim() }),
    ...((color === null || (Number.isInteger(color) && color >= 0 && color < 360)) && { color }),
  }
  return saveAccount({ ...account, ...changes })
}

export function removeAccount(id) {
  write('accounts.json', listAccounts().filter((a) => a.id !== id))
  removeSecret(id)
  removeSmime(id)
  removePgp(id)
  // What the settings and the muted list keep by the account's ID goes with it: nothing can look it up or undo it later.
  saveMuted(muted().filter((e) => e.accountId !== id))
  const { [id]: ___, ...otherAnswers } = noAnswer()
  saveNoAnswer(otherAnswers)
  // Who is blocked stays blocked in the other accounts.
  const { blocked, blockFilters, identities } = settings()
  const without = (byAddress) => Object.fromEntries(Object.entries(byAddress).map(([key, list]) => [key, list.filter((e) => e.accountId !== id)]))
  const { [id]: _, ...otherIdentities } = identities ?? {}
  const { [id]: __, ...otherFilters } = blockFilters ?? {}
  updateSettings({ ...(blocked && { blocked: without(blocked) }), ...(blockFilters && { blockFilters: otherFilters }), ...(identities && { identities: otherIdentities }) })
}

export function getSecret(id) {
  const sealed = read('secrets.json', {})[id]
  if (!sealed) throw new Error(t('No password or sign-in is saved for this account.'))
  return unseal(sealed)
}

export function setSecret(id, secret) {
  write('secrets.json', { ...read('secrets.json', {}), [id]: seal(secret) })
}

/** Whether a secret is kept under `id`, an account's or another, such as an AI provider's key (see ai.js). */
export const hasSecret = (id) => Boolean(read('secrets.json', {})[id])

export function removeSecret(id) {
  const { [id]: _, ...rest } = read('secrets.json', {})
  write('secrets.json', rest)
}

// S/MIME certificates, at most one per account, as smime.js reads them from a .p12 file: { [account id]: { certificates:
// [base64 DER, its own first], addresses, name, issuer, expires, sign (whether new mail from it is signed), key: its private
// key, sealed as the passwords are; or, for a certificate whose key stays in the macOS Keychain, keychain: true and no key) } }.
const certificates = () => read('smime.json', {})

/** What the account's certificate says, and whether its mail is signed, without the certificate and key; null without one. */
export function smimeInfo(id) {
  const saved = certificates()[id]
  if (!saved) return null
  const { certificates: _, key, ...info } = saved
  return { ...info, keychain: Boolean(saved.keychain) }
}

/** The account's certificates and private key, as smime.js signs and decrypts with them, or null. */
export function smimeIdentity(id) {
  const saved = certificates()[id]
  if (!saved) return null
  return {
    ...saved,
    certificates: saved.certificates.map((c) => Buffer.from(c, 'base64')),
    key: saved.key ? Buffer.from(unseal(saved.key), 'base64') : null,
  }
}

/** Every account's identity, which mail encrypted to any of them opens with. */
export const smimeIdentities = () => Object.keys(certificates()).map(smimeIdentity)

/** Keeps the identity, its key sealed here, or left in the Keychain where `key` is null. */
export function saveSmime(id, { certificates: certs, key, addresses, name, issuer, expires }) {
  const saved = { addresses, name, issuer, expires, sign: true, certificates: certs.map((c) => c.toString('base64')), ...(key ? { key: seal(key.toString('base64')) } : { keychain: true }) }
  write('smime.json', { ...certificates(), [id]: saved })
  return smimeInfo(id)
}

export function setSmimeSigning(id, sign) {
  const all = certificates()
  if (!all[id]) throw new Error(t('This account has no certificate.'))
  write('smime.json', { ...all, [id]: { ...all[id], sign: Boolean(sign) } })
  return smimeInfo(id)
}

export function removeSmime(id) {
  const { [id]: _, ...rest } = certificates()
  write('smime.json', rest)
}

// PGP keys, at most one per account, as pgp.js makes or reads them: { [account id]: { fingerprint, addresses, name, created,
// expires, sign (whether new mail from it is signed), publicKey: armoured, key: the private key, armoured and unlocked,
// sealed as the passwords are } }.
const pgpKeys = () => read('pgp.json', {})

/**
 * What the account's PGP key says, and whether its mail is signed, as Settings shows it: without the private key, nor the
 * public one, which /api/accounts/:id/pgp/public gives; null without one.
 * @returns {import('../api/accounts.js').PgpKey | null}
 */
export function pgpInfo(id) {
  const saved = pgpKeys()[id]
  if (!saved) return null
  const { key, publicKey, ...info } = saved
  return info
}

/** The account's PGP key, with its private key unsealed, as pgp.js signs and decrypts with it, or null. */
export function pgpIdentity(id) {
  const saved = pgpKeys()[id]
  return saved ? { ...saved, key: unseal(saved.key) } : null
}

/** Every account's PGP key, which mail encrypted to any of them opens with. */
export const pgpIdentities = () => Object.keys(pgpKeys()).map(pgpIdentity)

export function savePgp(id, { fingerprint, addresses, name, created, expires, publicKey, key }) {
  const saved = { fingerprint, addresses, name, created, expires, sign: true, publicKey, key: seal(key) }
  write('pgp.json', { ...pgpKeys(), [id]: saved })
  // Just saved, it is there.
  return /** @type {import('../api/accounts.js').PgpKey} */ (pgpInfo(id))
}

export function setPgpSigning(id, sign) {
  const all = pgpKeys()
  if (!all[id]) throw new Error(t('This account has no PGP key.'))
  write('pgp.json', { ...all, [id]: { ...all[id], sign: Boolean(sign) } })
  return /** @type {import('../api/accounts.js').PgpKey} */ (pgpInfo(id))
}

export function removePgp(id) {
  const { [id]: _, ...rest } = pgpKeys()
  write('pgp.json', rest)
}

// Other people's certificates and PGP keys, which mail to them is encrypted with (see keys.js): { smime: { [address]:
// [base64 DER, the newest last] }, pgp: { [address]: { key: armoured, from: 'mail' | 'attachment' | 'gossip' | 'directory' | 'keys.openpgp.org', at } } }.
export const peopleKeys = () => ({ smime: {}, pgp: {}, ...read('keys.json', {}) })
export const savePeopleKeys = (keys) => write('keys.json', keys)

// OAuth client registrations, one-time per installation: { google: { clientId, clientSecret }, microsoft: { clientId } }.
// A copy built to send to someone (`npm run package:share`) carries oauth.json in its Resources, so it signs in with
// Google and Microsoft without anyone putting the file in place; one in the app data still comes first.
export const oauthClients = () => read('oauth.json', null) ?? bundledOauthClients()

function bundledOauthClients() {
  if (!process.resourcesPath) return {}
  try {
    return JSON.parse(readFileSync(join(process.resourcesPath, 'oauth.json'), 'utf8'))
  } catch {
    return {}
  }
}
export const saveOauthClients = (clients) => write('oauth.json', clients)

// Preferences: { imagesFrom: [addresses, and @domains, whose mail shows remote images without asking],
// dismissedWarnings: [Message-IDs of messages whose reasons to be careful the user dismissed for good],
// trustedSenders: [addresses whose mail is warned of only where it couldn't be confirmed or forwards a doubtful message],
// signatures: { [account id]: text }, snippets: [{ name, text }],
// folderColors: { [account id]: { [path]: color } } for hosts whose folders have none,
// gmailSignatures: { [signature key]: Markdown } as Gmail last had each signature, see identities.js }. A setting about the
// user rather than this Mac goes in PORTABLE in settings-file.js too, so a settings file takes it to another Mac.
export const settings = () => read('settings.json', {})
export const updateSettings = (changes) => write('settings.json', { ...settings(), ...changes })

// Snoozed conversations and mail to send later, as schedule.js keeps them.
export const jobs = () => read('schedule.json', [])
export const saveJobs = (list) => write('schedule.json', list)

// The IDs of jobs a Mac handed over, with when, kept two days: one whose answer was lost is handed over again, and by then
// may have been done and gone from the jobs.
export const taken = () => read('taken.json', [])
export function saveTaken(list) {
  const since = new Date(Date.now() - 2 * 24 * 3600_000).toISOString()
  write('taken.json', list.filter((entry) => entry.at > since))
}

// When snoozed messages came back: [{ accountId, folder, messageId, at }], kept two weeks.
export const woken = () => read('woken.json', [])
export function addWoken(entry) {
  const since = new Date(Date.now() - 14 * 24 * 3600_000).toISOString()
  write('woken.json', [...woken().filter((w) => w.at > since), entry])
}

// How the user answered invitations in Dispatch: { [`${account id} ${event UID}`]: { answer, calendar } }, `answer`
// 'accepted', 'tentative' or 'declined', and `calendar` what the account's calendar said then; once that has changed,
// the answer was given again somewhere else. Older ones are only the answer.
export const answers = () => read('answers.json', {})
export const saveAnswer = (key, answer) => write('answers.json', { ...answers(), [key]: answer })

// Read receipts sent or refused: { [Message-ID]: 'sent' | 'refused' }, beside the $MDNSent keyword, which not every server
// keeps; see receipts.js.
export const receiptsAnswered = () => read('receipts.json', {})
export const saveReceipt = (messageId, how) => write('receipts.json', { ...receiptsAnswered(), [messageId]: how })

// Calendars as the user keeps them: { subscriptions: [{ id, url, added }] that Dispatch follows itself, and for every
// calendar, by its ID in calendars.js: names: { [id]: name } and colors: { [id]: '#rrggbb' } set in Dispatch, hidden: [ids] }.
export const calendarChoices = () => ({ subscriptions: [], names: {}, colors: {}, hidden: [], ...read('calendars.json', {}) })
export const saveCalendarChoices = (changes) => write('calendars.json', { ...calendarChoices(), ...changes })

// Address books Dispatch reads beside the accounts' contacts, as addressbooks.js keeps them: [{ id, kind: 'carddav' | 'ldap',
// name, url (a CardDAV book's home, an LDAP directory's server), username, account (a password account whose sign-in a
// CardDAV book uses instead), base (where an LDAP directory's people are), added }]. Their passwords are kept as accounts' are.
export const addressBooks = () => read('address-books.json', [])
export const saveAddressBooks = (list) => write('address-books.json', list)

// Filters Dispatch runs itself, for hosts that keep none: { [account id]: [filter] }, as mailbox.js describes them; and how far
// into each account's inbox rules.js has run them: { [account id]: { uidvalidity, uid } }.
export const localRules = () => read('rules.json', {})
export const saveLocalRules = (rules) => write('rules.json', rules)
export const rulesRun = () => read('rules-run.json', {})
export const saveRulesRun = (marks) => write('rules-run.json', marks)

// Muted conversations, as mute.js keeps them.
export const muted = () => read('muted.json', [])
export const saveMuted = (list) => write('muted.json', list)

// Messages marked as needing no answer, as no-answer.js keeps them: { [account id]: [Message-ID] }.
export const noAnswer = () => read('no-answer.json', {})
export const saveNoAnswer = (marks) => write('no-answer.json', marks)

// What this Mac last handed the Dispatch server it is linked to, as link.js keeps it: { accounts: { [id]: hash }, oauth,
// muted, rules: hashes }, so that only what changed goes again.
export const handedOver = () => read('link.json', {})
export const saveHandedOver = (state) => write('link.json', state)

// On a Dispatch server, what booking.js keeps: the booking settings and link the Mac handed it, the links for one message
// and the bookings made, as AVAILABILITY.md has it.
export const bookingData = () => read('booking.json', {})
export const saveBookingData = (data) => write('booking.json', data)

// What the user did to mail while its server could not be reached, as outbox.js keeps it until it is done.
export const outbox = () => read('outbox.json', [])
export const saveOutbox = (list) => write('outbox.json', list)

// Messages to start from, with their files, as templates.js keeps them.
export const templates = () => read('templates.json', [])
export const saveTemplates = (list) => write('templates.json', list)
