import { listAccounts } from '../accounts/accounts.ts'
import { settings, updateSettings } from '../settings.ts'
import * as ai from '../ai/ai.ts'
import * as calendars from '../calendar/calendars.ts'
import * as feeds from '../feeds/feeds.ts'
import * as identities from '../accounts/identities.ts'
import * as log from '../log.ts'
import { FEEDS, feedsOn } from '../mail/sources.ts'
import * as spotlight from '../spotlight.ts'
import * as appleTranslation from '../translation/apple.ts'
import * as sync from '../mail/sync.ts'
import { exportSettings, importSettings, PORTABLE } from '../settings-file.ts'
import * as voice from '../voice/voice.ts'
import { t } from '../words.ts'
import type { App, Settings } from '../api/settings.js'
import type { Context } from './shared.ts'

/** Routes for reading and changing settings, and for exporting and importing them as a file. */
export function settingsRoutes(app: App, { broadcast, calendarOn, desktop, fetchCalendars, fetchFeeds, fetchReputation, fetchTasks, speak, unreadCounts }: Context) {
  // `feeds` is feedsOn(), which also covers it never having been set.
  // `calendar`, `tasks` and `people` are on unless turned off.
  // `ai` is Settings → AI from ai.ts, without the key.
  // `appleTranslates` is the languages Apple's translation has on this Mac.
  const shownSettings = async () => ({ ...settings(), feeds: feedsOn(), calendar: settings().calendar !== false, tasks: settings().tasks !== false, people: settings().people !== false, ai: ai.state(), voice: voice.state(), appleTranslates: await appleTranslation.languages() })
  app.get('/api/settings', async (req, res) => res.json(await shownSettings()))

  /** Applies the side effects of the settings in `changes`, once saved. */
  function settingsChanged(changes: Partial<Settings>) {
    if (changes.appearance) desktop?.theme?.(changes.appearance.theme)
    if ('keys' in changes) desktop?.keys?.(changes.keys)
    if ('menuBar' in changes) desktop?.menuBar?.(changes.menuBar === true)
    if ('language' in changes) speak(changes.language)
    // Keeping mail longer fetches the text and HTML of older mail on the next syncs; shorter deletes the older mail.
    if ('keepMail' in changes) (sync.trimMail(), listAccounts().forEach(sync.everything), spotlight.soon())
    if ('keepOriginals' in changes) (sync.trimOriginals(), listAccounts().forEach(sync.everything))
    if ('spotlight' in changes) spotlight.update()
    if ('feeds' in changes) fetchFeeds()
    if ('linkSafety' in changes) fetchReputation()
    if ('calendar' in changes) fetchCalendars()
    if ('tasks' in changes || 'reminders' in changes) fetchTasks()
    // Inbox splits are saved searches and are counted separately; the Dock count leaves out the quiet ones.
    if ('badge' in changes || 'searches' in changes) unreadCounts().catch((error) => log.warn('unread: could not count', { error }))
  }

  // Exports settings as a file for another Mac, and imports one given as { text } (settings-file.ts). Feeds in the file
  // (when any are followed; an OPML file without feeds is omitted) are imported like an OPML import, and calendars are
  // refreshed to pick up the names and colours it sets.
  app.get('/api/settings/file', (req, res) => {
    res.attachment('Dispatch settings.json').type('application/json').send(exportSettings({ opml: feeds.list().length ? feeds.exportOpml() : '' }))
  })
  app.post('/api/settings/file', async (req, res) => {
    const { opml, ...result } = importSettings(String(req.body.text ?? ''))
    const imported = settings()
    settingsChanged(Object.fromEntries(PORTABLE.filter((key) => key in imported).map((key) => [key, imported[key]])))
    if (calendarOn()) calendars.refreshNow().then((changed) => changed && broadcast({ type: 'calendar' })).catch(() => {})
    const followed = opml ? await feeds.importOpml(opml) : null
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
    settingsChanged(req.body)
    res.json(await shownSettings())
    if (!req.body.signatures) return
    for (const account of listAccounts().filter((candidate) => candidate.kind === 'google')) {
      identities.pushSignatures(account, before, req.body.signatures).then((result) => {
        const error = result as (Error & { access?: unknown }) | null
        if (!error) return
        const why = error.access ? t('Google hasn’t allowed Dispatch to change Gmail’s settings; the account’s settings ask again.') : error.message
        broadcast({ type: 'notice', text: t('{account}’s signature is saved in Dispatch, not in Gmail. {why}', { account: account.email, why }) })
      })
    }
  })
}
