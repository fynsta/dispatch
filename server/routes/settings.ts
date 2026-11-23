import { calendarOn, peopleOn, settings, tasksOn, updateSettings } from '../settings.ts'
import * as ai from '../ai/ai.ts'
import * as identities from '../mail/identities.ts'
import * as log from '../log.ts'
import { feedsOn } from '../feeds/source.ts'
import { FEEDS } from '../mail/listed.ts'
import * as appleTranslation from '../translation/apple.ts'
import { exportSettings, importSettings, PORTABLE } from '../settings-file.ts'
import * as voice from '../voice/voice.ts'
import type { App } from '../api/settings.js'
import type { Context } from './shared.ts'
import * as store from '../feeds/store.ts'
import * as following from '../feeds/following.ts'

/** Routes for reading and changing settings, and for exporting and importing them as a file. */
export function settingsRoutes(app: App, { broadcast, calendarNews, restart }: Context) {
  // `ai` is Settings → AI from ai.ts, without the key.
  // `appleTranslates` is the languages Apple's translation has on this Mac.
  const shownSettings = async () => ({ ...settings(), feeds: feedsOn(), calendar: calendarOn(), tasks: tasksOn(), people: peopleOn(), ai: ai.state(), voice: voice.state(), appleTranslates: await appleTranslation.languages() })
  app.get('/api/settings', async (req, res) => res.json(await shownSettings()))

  // Exports settings as a file for another Mac, and imports one given as { text } (settings-file.ts). Feeds in the file
  // (when any are followed; an OPML file without feeds is omitted) are imported like an OPML import, and calendars are
  // refreshed to pick up the names and colours it sets.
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

  // Changed signatures are also pushed to Gmail; one Gmail refuses stays in Dispatch and the UI is told why.
  app.post('/api/settings', async (req, res) => {
    const before = settings().signatures
    // Settings → AI is changed through /api/ai, which keeps the key separate.
    const { ai: _, appleTranslates: __, ...changes } = req.body
    updateSettings(changes)
    restart(changes)
    res.json(await shownSettings())
    if (changes.signatures) identities.pushSignaturesEverywhere(before, changes.signatures, (text) => broadcast({ type: 'notice', text }))
  })
}
