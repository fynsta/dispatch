import { call } from '../api'
import { t } from '../i18n'
import { system } from '../platform'
import { moved } from '../order'
import { sectionOrder } from './sections'
import type { SectionId, Switched } from '../../../server/sections.ts'
import type { AccountChanges } from '../settings/AccountSettings'
import type { Appearance } from '../../../server/api/settings.ts'
import { phrase } from '../../../server/text/i18n.ts'
import { useData } from './data'

const OPENS_NOW = {
  mailApp: phrase('Mail links open in Dispatch now'),
  calendarApp: phrase('Calendar links open in Dispatch now'),
}

const NOT_YET = {
  mailApp: {
    mac: phrase('macOS asks whether mail links should open in Dispatch'),
    windows: phrase('Pick Dispatch for MAILTO in Windows’ Default apps, which just opened'),
    linux: phrase('Your desktop kept its mail app: pick Dispatch in its Default Applications'),
  },
  calendarApp: {
    mac: phrase('macOS asks whether calendar links should open in Dispatch'),
    windows: phrase('Pick Dispatch for WEBCAL in Windows’ Default apps, which just opened'),
    linux: phrase('Your desktop kept its calendar app: pick Dispatch in its Default Applications'),
  },
}

export function useSettingsActions({ recheckSafety }: { recheckSafety: () => void }) {
  const { setDesktop, notify, saveSettings, addToSetting, refreshIdentities, settings, setAccounts, refreshAccounts } = useData()
  const tellingRefusal = (change: Promise<void>) => {
    change.catch((e) => notify(e.message))
    return change
  }

  const openAtLogin = (on: boolean) => tellingRefusal(call('POST /api/desktop/login', { on }).then(({ login }) => setDesktop((d) => ({ ...d, login }))))

  const updateDispatch = (action: 'check' | 'install') => tellingRefusal(call('POST /api/desktop/updates', { action }).then(({ updates }) => setDesktop((d) => ({ ...d, updates }))))

  const makeDefault = (app: 'mailApp' | 'calendarApp') =>
    tellingRefusal(
      call('POST /api/desktop/default-app', { app }).then((apps) => {
        setDesktop((d) => ({ ...d, ...apps }))
        notify(apps[app] === 'default' ? t(OPENS_NOW[app]) : t(NOT_YET[app][system]))
      }),
    )

  function openMailLinksHere() {
    try {
      navigator.registerProtocolHandler('mailto', `${location.origin}${location.pathname}?mailto=%s`)
    } catch (e) {
      notify((e as Error).message)
    }
  }

  function saveAccount(id: string, account: AccountChanges['account']) {
    setAccounts((list) => list && list.map((a) => (a.id === id ? { ...a, ...account } : a)))
    const saving = call('PATCH /api/accounts/:id', { id }, account).then(() => {
      if (account.name !== undefined) refreshIdentities()
    })
    saving.catch(refreshAccounts)
    return tellingRefusal(saving)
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

  return { openAtLogin, updateDispatch, makeDefault, openMailLinksHere, saveAccount, turnSection, moveSection, placeReader, dismissWarning }
}
