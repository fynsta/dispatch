import { call } from '../api'
import { t } from '../i18n'
import { system } from '../platform'
import { moved } from '../order'
import { sectionOrder } from './sections'
import type { SectionId, Switched } from '../../../server/sections.ts'
import type { AccountChanges } from '../settings/AccountSettings'
import type { Appearance, Settings } from '../../../server/api/settings.js'
import { phrase } from '../../../server/text/i18n.ts'
import { useData } from './data'

/** Notice shown when asking to become the default mail app didn't finish: the system prompts, or the user must pick Dispatch. */
const NOT_YET = {
  mac: phrase('macOS asks whether mail links should open in Dispatch'),
  windows: phrase('Pick Dispatch for MAILTO in Windows’ Default apps, which just opened'),
  linux: phrase('Your desktop kept its mail app: pick Dispatch in its Default Applications'),
}

/** Settings actions: open at login, updates, default mail app, signatures, identities, account changes, trusting senders. */
export function useSettingsActions({ recheckSafety }: { recheckSafety: () => void }) {
  const { setDesktop, notify, saveSettings, refreshIdentities, settings, setAccounts, refreshAccounts } = useData()
  async function openAtLogin(on: boolean) {
    try {
      const { login } = await call('POST /api/desktop/login', { on })
      setDesktop((d) => ({ ...d, login }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** Checks for an update, or restarts into the downloaded one (Settings → General, ⌘K). Progress arrives as an 'update' event. */
  async function updateDispatch(action: 'check' | 'install') {
    try {
      const { updates } = await call('POST /api/desktop/updates', { action })
      setDesktop((d) => ({ ...d, updates }))
      if (updates.status === 'current') notify(t('Dispatch is up to date.'))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  async function makeDefaultMailApp() {
    try {
      const { mailApp } = await call('POST /api/desktop/mail-app')
      setDesktop((d) => ({ ...d, mailApp }))
      notify(mailApp === 'default' ? t('Mail links open in Dispatch now') : t(NOT_YET[system]))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  const saveIdentities = (changes: Pick<Settings, 'identities' | 'signatures'>) => saveSettings(changes, refreshIdentities)

  /** Saves an account's changes (applied to the UI at once) and its signature. */
  async function saveAccount(id: string, { account, signature }: AccountChanges) {
    if (signature !== undefined) saveSettings({ signatures: { ...settings.signatures, [id]: signature } })
    if (!Object.keys(account).length) return
    setAccounts((list) => list && list.map((a) => (a.id === id ? { ...a, ...account } : a)))
    try {
      await call('PATCH /api/accounts/:id', { id }, account)
      // The account's own identity carries its sender name.
      if (account.name !== undefined) refreshIdentities()
    } catch (e) {
      notify((e as Error).message)
      refreshAccounts()
    }
  }

  function turnSection(id: Switched, on: boolean) {
    saveSettings({ [id]: on })
  }

  /** Moves a section in the rail to just before, or with `after` just after, another. */
  function moveSection(from: SectionId, to: SectionId, after: boolean) {
    saveSettings({ sectionOrder: moved(sectionOrder(settings), from, to, after) })
  }

  /** Where mail opens: in the list's place, or to the right of or below it. */
  const placeReader = (readingPane: NonNullable<Appearance['readingPane']>) => saveSettings({ appearance: { ...settings.appearance, readingPane } })

  /** Dismisses a warning for good: for one message (by Message-ID) or for all mail from a sender (by address). */
  function dismissWarning(how: { messageId: string } | { sender: string }) {
    saveSettings(
      'sender' in how
        ? { trustedSenders: [...new Set([...(settings.trustedSenders ?? []), how.sender])] }
        : { dismissedWarnings: [...new Set([...(settings.dismissedWarnings ?? []), how.messageId])] },
      recheckSafety,
    )
  }

  return { openAtLogin, updateDispatch, makeDefaultMailApp, saveIdentities, saveAccount, turnSection, moveSection, placeReader, dismissWarning }
}
