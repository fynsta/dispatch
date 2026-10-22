import { app, safeStorage } from 'electron'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// An account: { id, kind: 'google' | 'microsoft' | 'password', name, email, username, imap: { host, port }, smtp: { host, port } },
// and once its calendars show, calendar: { url } where they come from (see caldav.js and gcal.js),
// and as set in Dispatch, its label (what Dispatch calls it, else its address or domain) and color (a hue, else one from its ID).
// Its password or OAuth refresh token is stored apart, encrypted with a key macOS keeps in the Keychain.
const file = (name) => join(app.getPath('userData'), name)

function read(name, fallback) {
  try {
    return JSON.parse(readFileSync(file(name), 'utf8'))
  } catch {
    return fallback
  }
}

function write(name, value) {
  mkdirSync(app.getPath('userData'), { recursive: true })
  writeFileSync(file(name), JSON.stringify(value, null, 2), { mode: 0o600 })
}

export const listAccounts = () => read('accounts.json', [])

export function getAccount(id) {
  const account = listAccounts().find((a) => a.id === id)
  if (!account) throw new Error('That account no longer exists.')
  return account
}

// Adding an address that is already set up replaces that account in its place, keeping its label and color, and its
// calendars, once they are shown.
export function saveAccount(account) {
  const accounts = listAccounts()
  const existing = accounts.find((a) => a.id === account.id || a.email === account.email)
  const saved = { label: existing?.label, color: existing?.color, calendar: existing?.calendar, ...account, id: existing?.id ?? account.id ?? randomUUID() }
  write('accounts.json', existing ? accounts.map((a) => (a === existing ? saved : a)) : [...accounts, saved])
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
}

export function getSecret(id) {
  const sealed = read('secrets.json', {})[id]
  if (!sealed) throw new Error('No password or sign-in is saved for this account.')
  return safeStorage.decryptString(Buffer.from(sealed, 'base64'))
}

export function setSecret(id, secret) {
  write('secrets.json', { ...read('secrets.json', {}), [id]: safeStorage.encryptString(secret).toString('base64') })
}

/** Whether a secret is kept under `id`, an account's or another, such as an AI provider's key (see ai.js). */
export const hasSecret = (id) => Boolean(read('secrets.json', {})[id])

export function removeSecret(id) {
  const { [id]: _, ...rest } = read('secrets.json', {})
  write('secrets.json', rest)
}

// S/MIME certificates, at most one per account, as smime.js reads them from a .p12 file: { [account id]: { certificates:
// [base64 DER, its own first], addresses, name, issuer, expires, sign (whether new mail from it is signed), key: its private
// key, sealed as the passwords are } }.
const certificates = () => read('smime.json', {})

/** What the account's certificate says, and whether its mail is signed, without the certificate and key; null without one. */
export function smimeInfo(id) {
  const saved = certificates()[id]
  if (!saved) return null
  const { certificates: _, key, ...info } = saved
  return info
}

/** The account's certificates and private key, as smime.js signs and decrypts with them, or null. */
export function smimeIdentity(id) {
  const saved = certificates()[id]
  if (!saved) return null
  return {
    ...saved,
    certificates: saved.certificates.map((c) => Buffer.from(c, 'base64')),
    key: Buffer.from(safeStorage.decryptString(Buffer.from(saved.key, 'base64')), 'base64'),
  }
}

/** Every account's identity, which mail encrypted to any of them opens with. */
export const smimeIdentities = () => Object.keys(certificates()).map(smimeIdentity)

export function saveSmime(id, { certificates: certs, key, addresses, name, issuer, expires }) {
  const saved = { addresses, name, issuer, expires, sign: true, certificates: certs.map((c) => c.toString('base64')), key: safeStorage.encryptString(key.toString('base64')).toString('base64') }
  write('smime.json', { ...certificates(), [id]: saved })
  return smimeInfo(id)
}

export function setSmimeSigning(id, sign) {
  const all = certificates()
  if (!all[id]) throw new Error('This account has no certificate.')
  write('smime.json', { ...all, [id]: { ...all[id], sign: Boolean(sign) } })
  return smimeInfo(id)
}

export function removeSmime(id) {
  const { [id]: _, ...rest } = certificates()
  write('smime.json', rest)
}

// OAuth client registrations, one-time per installation: { google: { clientId, clientSecret }, microsoft: { clientId } }.
export const oauthClients = () => read('oauth.json', {})

// Preferences: { imagesFrom: [addresses, and @domains, whose mail shows remote images without asking],
// signatures: { [account id]: text }, snippets: [{ name, text }],
// folderColors: { [account id]: { [path]: color } } for hosts whose folders have none,
// gmailSignatures: { [signature key]: Markdown } as Gmail last had each signature, see identities.js }.
export const settings = () => read('settings.json', {})
export const updateSettings = (changes) => write('settings.json', { ...settings(), ...changes })

// Snoozed conversations and mail to send later, as schedule.js keeps them.
export const jobs = () => read('schedule.json', [])
export const saveJobs = (list) => write('schedule.json', list)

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

// Calendars as the user keeps them: { subscriptions: [{ id, url, added }] that Dispatch follows itself, and for every
// calendar, by its ID in calendars.js: names: { [id]: name } and colors: { [id]: '#rrggbb' } set in Dispatch, hidden: [ids] }.
export const calendarChoices = () => ({ subscriptions: [], names: {}, colors: {}, hidden: [], ...read('calendars.json', {}) })
export const saveCalendarChoices = (changes) => write('calendars.json', { ...calendarChoices(), ...changes })

// Filters Dispatch runs itself, for hosts that keep none: { [account id]: [filter] }, as mailbox.js describes them; and how far
// into each account's inbox rules.js has run them: { [account id]: { uidvalidity, uid } }.
export const localRules = () => read('rules.json', {})
export const saveLocalRules = (rules) => write('rules.json', rules)
export const rulesRun = () => read('rules-run.json', {})
export const saveRulesRun = (marks) => write('rules-run.json', marks)

// Muted conversations, as mute.js keeps them.
export const muted = () => read('muted.json', [])
export const saveMuted = (list) => write('muted.json', list)

// What the user did to mail while its server could not be reached, as outbox.js keeps it until it is done.
export const outbox = () => read('outbox.json', [])
export const saveOutbox = (list) => write('outbox.json', list)

// Messages to start from, with their files, as templates.js keeps them.
export const templates = () => read('templates.json', [])
export const saveTemplates = (list) => write('templates.json', list)
