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

const NOT_YET = {
  mac: phrase('macOS asks whether mail links should open in Dispatch'),
  windows: phrase('Pick Dispatch for MAILTO in Windows’ Default apps, which just opened'),
  linux: phrase('Your desktop kept its mail app: pick Dispatch in its Default Applications'),
}

export function useSettingsActions({ recheckSafety }: { recheckSafety: () => void }) {
  const { setDesktop, notify, saveSettings, addToSetting, refreshIdentities, settings, setAccounts, refreshAccounts } = useData()
  async function openAtLogin(on: boolean) {
    try {
      const { login } = await call('POST /api/desktop/login', { on })
      setDesktop((d) => ({ ...d, login }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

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

  async function saveAccount(id: string, { account, signature }: AccountChanges) {
    if (signature !== undefined) saveSettings({ signatures: { ...settings.signatures, [id]: signature } })
    if (!Object.keys(account).length) return
    setAccounts((list) => list && list.map((a) => (a.id === id ? { ...a, ...account } : a)))
    try {
      await call('PATCH /api/accounts/:id', { id }, account)
      if (account.name !== undefined) refreshIdentities()
    } catch (e) {
      notify((e as Error).message)
      refreshAccounts()
    }
  }

  function turnSection(id: Switched, on: boolean) {
    saveSettings({ [id]: on })
  }

  function moveSection(from: SectionId, to: SectionId, after: boolean) {
    saveSettings({ sectionOrder: moved(sectionOrder(settings), from, to, after) })
  }

  const placeReader = (readingPane: NonNullable<Appearance['readingPane']>) => saveSettings({ appearance: { ...settings.appearance, readingPane } })

  function dismissWarning(how: { messageId: string } | { sender: string }) {
    if ('sender' in how) addToSetting('trustedSenders', how.sender, recheckSafety)
    else addToSetting('dismissedWarnings', how.messageId, recheckSafety)
  }

  return { openAtLogin, updateDispatch, makeDefaultMailApp, saveIdentities, saveAccount, turnSection, moveSection, placeReader, dismissWarning }
}
