import { isOn, settings, updateSettings } from '../settings.ts'
import { SWITCHED } from '../sections.ts'
import * as ai from '../ai/ai.ts'
import * as identities from '../mail/identities.ts'
import * as log from '../log.ts'
import { FEEDS } from '../mail/listed.ts'
import * as appleTranslation from '../translation/apple.ts'
import { exportSettings, importSettings, PORTABLE } from '../settings-file.ts'
import * as voice from '../voice/voice.ts'
import type { App } from '../api/settings.js'
import type { Context } from './shared.ts'
import * as store from '../feeds/store.ts'
import * as following from '../feeds/following.ts'

export function settingsRoutes(app: App, { broadcast, calendarNews, restart }: Context) {
  const shownSettings = async () => ({ ...settings(), ...Object.fromEntries(SWITCHED.map((id) => [id, isOn(id)])), ai: ai.state(), voice: voice.state(), appleTranslates: await appleTranslation.languages() })
  app.get('/api/settings', async (req, res) => res.json(await shownSettings()))

  app.get('/api/settings/file', (req, res) => {
    res.attachment('Dispatch settings.json').type('application/json').send(exportSettings({ opml: store.list().length ? following.exportOpml() : '' }))
  })
  app.post('/api/settings/file', async (req, res) => {
    const { opml, ...result } = importSettings(String(req.body.text ?? ''))
    const imported = settings()
    restart(Object.fromEntries(PORTABLE.filter((key) => key in imported).map((key) => [key, imported[key]])))
    calendarNews()
    const followed = opml ? await following.importOpml(opml) : null
    if (followed?.added) broadcast({ type: 'mail', accountId: FEEDS })
    log.info('settings: imported a settings file', { settings: result.settings, templates: result.templates, missing: result.missing.length, feeds: followed?.added ?? 0 })
    res.json({ ...result, feeds: followed?.added ?? 0, shown: await shownSettings() })
  })

  app.post('/api/settings', async (req, res) => {
    const before = settings().signatures
    const { ai: _, appleTranslates: __, ...changes } = req.body
    updateSettings(changes)
    restart(changes)
    res.json(await shownSettings())
    if (changes.signatures) identities.pushSignaturesEverywhere(before, changes.signatures, (text) => broadcast({ type: 'notice', text }))
  })
}
