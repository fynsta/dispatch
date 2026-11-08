import { listAccounts } from '../accounts/accounts.ts'
import { calendarOn, peopleOn, settings, tasksOn, updateSettings } from '../settings.ts'
import * as ai from '../ai/ai.ts'
import * as calendars from '../calendar/calendars.ts'
import * as identities from '../accounts/identities.ts'
import * as log from '../log.ts'
import { feedsOn } from '../feeds/source.ts'
import { ID as FEEDS } from '../feeds/store.ts'
import * as spotlight from '../system/spotlight.ts'
import * as appleTranslation from '../translation/apple.ts'
import * as sync from '../mail/sync.ts'
import { exportSettings, importSettings, PORTABLE } from '../settings-file.ts'
import * as voice from '../voice/voice.ts'
import { t } from '../text/words.ts'
import type { App, Settings } from '../api/settings.js'
import type { Context } from './shared.ts'
import * as store from '../feeds/store.ts'
import * as following from '../feeds/following.ts'

/** Routes for reading and changing settings, and for exporting and importing them as a file. */
export function settingsRoutes(app: App, { broadcast, desktop, fetchCalendars, fetchFeeds, fetchReputation, fetchTasks, recount, speak }: Context) {
  // `ai` is Settings → AI from ai.ts, without the key.
  // `appleTranslates` is the languages Apple's translation has on this Mac.
  const shownSettings = async () => ({ ...settings(), feeds: feedsOn(), calendar: calendarOn(), tasks: tasksOn(), people: peopleOn(), ai: ai.state(), voice: voice.state(), appleTranslates: await appleTranslation.languages() })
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
    // Feeds' folders and unread counts are listed only while feeds are on.
    if ('feeds' in changes) (fetchFeeds(), broadcast({ type: 'folders', accountId: FEEDS }), broadcast({ type: 'mail', accountId: FEEDS }))
    if ('linkSafety' in changes) fetchReputation()
    if ('calendar' in changes) fetchCalendars()
    if ('tasks' in changes || 'reminders' in changes) fetchTasks()
    // Inbox splits are saved searches and are counted separately; the Dock count leaves out the quiet ones.
    if ('badge' in changes || 'searches' in changes) recount()
  }

  // Exports settings as a file for another Mac, and imports one given as { text } (settings-file.ts). Feeds in the file
  // (when any are followed; an OPML file without feeds is omitted) are imported like an OPML import, and calendars are
  // refreshed to pick up the names and colours it sets.
  app.get('/api/settings/file', (req, res) => {
    res.attachment('Dispatch settings.json').type('application/json').send(exportSettings({ opml: store.list().length ? following.exportOpml() : '' }))
  })
  app.post('/api/settings/file', async (req, res) => {
    const { opml, ...result } = importSettings(String(req.body.text ?? ''))
    const imported = settings()
    settingsChanged(Object.fromEntries(PORTABLE.filter((key) => key in imported).map((key) => [key, imported[key]])))
    if (calendarOn()) calendars.refreshNow().then((changed) => changed && broadcast({ type: 'calendar' })).catch(() => {})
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
