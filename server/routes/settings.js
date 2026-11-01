import { listAccounts } from '../accounts/accounts.js'
import { settings, updateSettings } from '../settings.js'
import * as ai from '../ai/ai.js'
import * as calendars from '../calendar/calendars.js'
import * as feeds from '../feeds/feeds.js'
import * as identities from '../accounts/identities.js'
import * as log from '../log.js'
import { FEEDS, feedsOn } from '../mail/sources.js'
import * as spotlight from '../spotlight.js'
import * as sync from '../mail/sync.js'
import { exportSettings, importSettings, PORTABLE } from '../settings-file.js'
import * as voice from '../voice/voice.js'
import { t } from '../words.js'

/**
 * Settings: reading and changing them, and settings as a file.
 * @param {import('../api/settings.js').App} app
 * @param {import('./shared.js').Context} context
 */
export function settingsRoutes(app, { broadcast, calendarOn, desktop, fetchCalendars, fetchFeeds, fetchReputation, fetchTasks, speak, unreadCounts }) {
  // `feeds` is whether feeds are on, as feedsOn() works it out where it was never set.
  // `calendar`, `tasks` and `people` are on unless turned off.
  // `ai` is Settings → AI as ai.js shows it, without the key.
  const shownSettings = () => ({ ...settings(), feeds: feedsOn(), calendar: settings().calendar !== false, tasks: settings().tasks !== false, people: settings().people !== false, ai: ai.state(), voice: voice.state() })
  app.get('/api/settings', (req, res) => res.json(shownSettings()))

  /** What follows from settings that `changes` changed, once they are saved. */
  function settingsChanged(changes) {
    if (changes.appearance) desktop?.theme?.(changes.appearance.theme)
    if ('keys' in changes) desktop?.keys?.(changes.keys)
    if ('language' in changes) speak(changes.language)
    // Kept longer, the text and HTML of older mail come with the next syncs; shorter, what is older goes.
    if ('keepMail' in changes) (sync.trimMail(), listAccounts().forEach(sync.everything), spotlight.soon())
    if ('keepOriginals' in changes) (sync.trimOriginals(), listAccounts().forEach(sync.everything))
    if ('spotlight' in changes) spotlight.update()
    if ('feeds' in changes) fetchFeeds()
    if ('linkSafety' in changes) fetchReputation()
    if ('calendar' in changes) fetchCalendars()
    if ('tasks' in changes || 'reminders' in changes) fetchTasks()
    // The splits of the inbox, which saved searches are, count apart, and the Dock leaves out the quiet ones'.
    if ('badge' in changes || 'searches' in changes) unreadCounts().catch((error) => log.warn('unread: could not count', { error }))
  }

  // Settings as a file to take to another Mac, and taking those of one, given as { text }; see settings-file.js. The feeds
  // in it, when any are followed (an OPML file without any isn't one), are followed as an OPML file's are, and the
  // calendars read again with the names and colours it gave them.
  app.get('/api/settings/file', (req, res) => {
    res.attachment('Dispatch settings.json').type('application/json').send(exportSettings({ opml: feeds.list().length ? feeds.exportOpml() : '' }))
  })
  app.post('/api/settings/file', async (req, res) => {
    const { opml, ...result } = importSettings(String(req.body.text ?? ''))
    const brought = settings()
    settingsChanged(Object.fromEntries(PORTABLE.filter((key) => key in brought).map((key) => [key, brought[key]])))
    if (calendarOn()) calendars.refreshNow().then((changed) => changed && broadcast({ type: 'calendar' })).catch(() => {})
    const followed = opml ? await feeds.importOpml(opml) : null
    if (followed?.added) broadcast({ type: 'mail', accountId: FEEDS })
    log.info('settings: imported a settings file', { settings: result.settings, templates: result.templates, missing: result.missing.length, feeds: followed?.added ?? 0 })
    res.json({ ...result, feeds: followed?.added ?? 0, shown: shownSettings() })
  })

  // Signatures that change go to Gmail as well; one it refuses stays in Dispatch, and the UI hears why.
  app.post('/api/settings', (req, res) => {
    const before = settings().signatures
    // Settings → AI changes through /api/ai, which keeps the key apart.
    const { ai: _, ...changes } = req.body
    updateSettings(changes)
    settingsChanged(req.body)
    res.json(shownSettings())
    if (!req.body.signatures) return
    for (const account of listAccounts().filter((a) => a.kind === 'google')) {
      identities.pushSignatures(account, before, req.body.signatures).then((error) => {
        if (!error) return
        const why = error.access ? t('Google hasn’t allowed Dispatch to change Gmail’s settings; the account’s settings ask again.') : error.message
        broadcast({ type: 'notice', text: t('{account}’s signature is saved in Dispatch, not in Gmail. {why}', { account: account.email, why }) })
      })
    }
  })
}
