import type * as React from 'react'
import { call } from '../api'
import { t } from '../i18n'
import { system } from '../platform'
import { moved } from '../order'
import { sectionOrder } from './sections'
import type { SectionId, Switched } from '../../../server/sections.ts'
import type { AccountChanges } from '../settings/AccountSettings'
import type { Account } from '../../../server/api/accounts.js'
import type { Settings } from '../../../server/api/settings.js'
import { phrase } from '../../../server/text/i18n.ts'
import type { Desktop } from '../../../server/api/desktop.js'

/** Notice shown when asking to become the default mail app didn't finish: the system prompts, or the user must pick Dispatch. */
const NOT_YET = {
  mac: phrase('macOS asks whether mail links should open in Dispatch'),
  windows: phrase('Pick Dispatch for MAILTO in Windows’ Default apps, which just opened'),
  linux: phrase('Your desktop kept its mail app: pick Dispatch in its Default Applications'),
}

/** Settings actions: open at login, updates, default mail app, signatures, identities, account changes. */
export function settingsActions(scope: SettingsActionsScope) {
  const {
    setDesktop, notify, saveSettings, setSettings, refreshIdentities, settings, setAccounts, refreshAccounts
  } = scope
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

  const saveWriting = (changes: Pick<Settings, 'signatures' | 'snippets'>) => saveSettings(changes)

  function saveIdentities(changes: Pick<Settings, 'identities' | 'signatures'>) {
    setSettings((s) => ({ ...s, ...changes }))
    call('POST /api/settings', changes)
      .then(refreshIdentities)
      .catch((e) => notify(e.message))
  }

  /** Saves an account's changes (applied to the UI at once) and its signature. */
  async function saveAccount(id: string, { account, signature }: AccountChanges) {
    if (signature !== undefined) saveWriting({ signatures: { ...settings.signatures, [id]: signature } })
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
  return { openAtLogin, updateDispatch, makeDefaultMailApp, saveWriting, saveIdentities, saveAccount, turnSection, moveSection }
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
