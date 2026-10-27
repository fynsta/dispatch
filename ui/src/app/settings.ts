import type * as React from 'react'
import { api, call, type Account, type Settings, type Updates } from '../api'
import { phrase, t } from '../i18n'
import { system } from '../platform'
import type { AccountChanges } from '../settings/AccountSettings'
import type { Desktop } from './shared'

/** What happens when Dispatch asked to become the mail app and isn't yet: the system asks, or has the user pick it. */
const NOT_YET = {
  mac: phrase('macOS asks whether mail links should open in Dispatch'),
  windows: phrase('Pick Dispatch for MAILTO in Windows’ Default apps, which just opened'),
  linux: phrase('Your desktop kept its mail app: pick Dispatch in its Default Applications'),
}

/** What Settings does with this Mac and the accounts: opening at login, updating, the mail app, signatures, identities. */
export function settingsActions(scope: SettingsActionsScope) {
  const {
    setDesktop, notify, saveSettings, setSettings, refreshIdentities, settings, setAccounts, refreshAccounts
  } = scope
  async function openAtLogin(on: boolean) {
    try {
      const { login } = await api<{ login: boolean }>('desktop/login', { on })
      setDesktop((d) => ({ ...d, login }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** Settings → General and ⌘K: look for an update, or restart into the one downloaded. What comes of it arrives as an 'update' event. */
  async function updateDispatch(action: 'check' | 'install') {
    try {
      const { updates } = await api<{ updates: Updates }>('desktop/updates', { action })
      setDesktop((d) => ({ ...d, updates }))
      if (updates.status === 'current') notify(t('Dispatch is up to date.'))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  async function makeDefaultMailApp() {
    try {
      const { mailApp } = await api<{ mailApp: Desktop['mailApp'] }>('desktop/mail-app', {})
      setDesktop((d) => ({ ...d, mailApp }))
      notify(mailApp === 'default' ? t('Mail links open in Dispatch now') : t(NOT_YET[system]))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  const saveWriting = (changes: Pick<Settings, 'signatures' | 'snippets'>) => saveSettings(changes)

  function saveIdentities(changes: Pick<Settings, 'identities' | 'signatures'>) {
    setSettings((s) => ({ ...s, ...changes }))
    call('POST /api/settings', changes)
      .then(refreshIdentities)
      .catch((e) => notify(e.message))
  }

  /** Saves an account's settings: what changed of the account, shown at once, and its signature. */
  async function saveAccount(id: string, { account, signature }: AccountChanges) {
    if (signature !== undefined) saveWriting({ signatures: { ...settings.signatures, [id]: signature } })
    if (!Object.keys(account).length) return
    setAccounts((list) => list && list.map((a) => (a.id === id ? { ...a, ...account } : a)))
    try {
      await call('PATCH /api/accounts/:id', { id }, account)
      // The name mail goes with is the account's own identity's.
      if (account.name !== undefined) refreshIdentities()
    } catch (e) {
      notify((e as Error).message)
      refreshAccounts()
    }
  }
  return { openAtLogin, updateDispatch, makeDefaultMailApp, saveWriting, saveIdentities, saveAccount }
}

export type SettingsActionsScope = {
  setDesktop: React.Dispatch<React.SetStateAction<Desktop>>
  notify: (text: string, undo?: boolean, duration?: number) => void
  saveSettings: (changes: Partial<Settings>) => void
  setSettings: React.Dispatch<React.SetStateAction<Settings>>
  refreshIdentities: () => void
  settings: Settings
  setAccounts: React.Dispatch<React.SetStateAction<Account[] | null>>
  refreshAccounts: () => Promise<void>
}
