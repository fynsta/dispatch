import { BookOpen } from 'lucide-react'
import { useEffect, useState } from 'react'
import { call } from '../api'
import { Choice, Group, Hint, Switch } from '../components/Controls'
import { languageName, t } from '../i18n'
import { shown, useKey } from '../keys'
import { describe } from '../times'
import { SetAside } from './SetAside'
import type { SectionEntry } from './sections'
import type { LinkSafety } from '../../../server/api/trust.js'
import type { Settings } from '../../../server/api/settings.js'
import { phrase } from '../../../server/text/i18n.ts'

/** The senders whose images show without asking: none while all images show. */
const imagesAllowedFrom = (settings: Settings) => ((settings.images ?? 'ask') === 'ask' ? (settings.imagesFrom ?? []) : [])

export const readingSection: SectionEntry = {
  id: 'reading',
  label: phrase('Reading'),
  icon: BookOpen,
  find: [
    { label: phrase('Mark mail read'), also: 'unread' },
    { label: phrase('List mail'), also: 'order sort oldest newest first reverse' },
    { label: phrase('Done in the person panel'), also: 'archive answered' },
    { label: phrase('Translate with'), also: 'translate translation apple ai on device' },
    { label: phrase('Not offered to translate'), also: 'translate translation languages read', when: (s) => Boolean(s.untranslated?.length) },
    { label: phrase('Always translated'), also: 'translate translation languages automatic', when: (s) => Boolean(s.alwaysTranslated?.length) },
    { label: phrase('Images in mail'), also: 'privacy remote pictures load show block tracking pixels trackers' },
    { label: phrase('Images always shown from'), also: 'privacy allowed senders domains remote pictures', when: (s) => imagesAllowedFrom(s).length > 0 },
    { label: phrase('Read receipts'), also: 'privacy receipt disposition notification mdn return opened' },
    { label: phrase('Check links against PhishTank'), also: 'privacy phishing malicious unsafe links reputation safety' },
  ],
}

/**
 * Settings → Reading: when mail is marked read, which way lists run, translation, and what mail may learn about being
 * read (images, read receipts), with checking its links against PhishTank. Saved on each change.
 */
export function ReadingSettings({ settings, onSave }: { settings: Settings; onSave: (changes: Partial<Settings>) => void }) {
  // The current key for Mark read / unread, which Settings → Shortcuts may have changed.
  const readKey = useKey()('read')
  const allowed = imagesAllowedFrom(settings)
  return (
    <div className="reading">
      <h2>{t('Reading')}</h2>

      <Group>
        <Choice
          label={t('Mark mail read')}
          value={settings.markRead ?? 'open'}
          options={[
            ['open', t('When it opens')],
            ['later', t('After 3 seconds')],
            ['never', readKey ? t('Only with {key}', { key: readKey }) : shown(t('Only from ⌘K'))],
          ]}
          onChange={(markRead) => onSave({ markRead })}
        />
        <Choice
          label={t('List mail')}
          value={settings.listOrder ?? 'newest'}
          options={[
            ['newest', t('Newest first')],
            ['oldest', t('Oldest first')],
          ]}
          onChange={(listOrder) => onSave({ listOrder })}
        />
        <Choice
          label={t('Done in the person panel')}
          value={settings.answerDone ?? 'keep'}
          options={[
            ['keep', t('Leaves the message in the inbox')],
            ['archive', t('Archives it')],
          ]}
          onChange={(answerDone) => onSave({ answerDone })}
        />
      </Group>

      {Boolean(settings.appleTranslates?.length || settings.untranslated?.length || settings.alwaysTranslated?.length) && (
        <Group title={t('Translation')}>
          {Boolean(settings.appleTranslates?.length) && (
            <>
              <Choice label={t('Translate with')} value={settings.translator ?? 'apple'} options={[['apple', t('Apple')], ['ai', t('AI')]]} onChange={(translator) => onSave({ translator })} />
              {settings.translator === 'ai' && !settings.ai?.ready && <Hint>{t('Set up AI in Settings → AI to translate with it.')}</Hint>}
            </>
          )}
          <SetAside
            label={t('Not offered to translate')}
            items={(settings.untranslated ?? []).map((tag) => [tag, languageName(tag)])}
            undo={t('Offer again')}
            onUndo={(tag) => onSave({ untranslated: settings.untranslated?.filter((one) => one !== tag) })}
          />
          <SetAside
            label={t('Always translated')}
            items={(settings.alwaysTranslated ?? []).map((tag) => [tag, languageName(tag)])}
            undo={t('Stop')}
            onUndo={(tag) => onSave({ alwaysTranslated: settings.alwaysTranslated?.filter((one) => one !== tag) })}
          />
        </Group>
      )}

      <Group title={t('Privacy')}>
        <Choice
          label={t('Images in mail')}
          value={settings.images ?? 'ask'}
          options={[
            ['ask', t('Ask first')],
            ['always', t('Always show')],
          ]}
          onChange={(images) => onSave({ images })}
        />
        <SetAside
          label={t('Images always shown from')}
          items={allowed.map((sender) => [sender, sender.replace(/^@/, '')])}
          undo={t('Remove')}
          onUndo={(sender) => onSave({ imagesFrom: allowed.filter((s) => s !== sender) })}
        />
        <Choice
          label={t('Read receipts')}
          value={settings.receipts ?? 'ask'}
          options={[
            ['ask', t('Ask each time')],
            ['always', t('Always send')],
            ['never', t('Never send')],
          ]}
          onChange={(receipts) => onSave({ receipts })}
        />
        <LinkSafetySetting enabled={settings.linkSafety === true} onSave={onSave} />
      </Group>
    </div>
  )
}

function LinkSafetySetting({ enabled, onSave }: { enabled: boolean; onSave: (changes: Partial<Settings>) => void }) {
  const [status, setStatus] = useState<Pick<LinkSafety, 'current' | 'error' | 'checked' | 'expires'> | null>(null)
  useEffect(() => {
    if (!enabled) { setStatus(null); return }
    let active = true
    const check = () => call('GET /api/link-safety').then((s) => active && setStatus(s)).catch(() => active && setStatus({ current: false, error: true, checked: null, expires: null }))
    void check()
    const timer = setInterval(() => void check(), 15_000)
    return () => { active = false; clearInterval(timer) }
  }, [enabled])
  return <>
    <Switch label={t('Check links against PhishTank')} checked={enabled} onChange={(linkSafety) => onSave({ linkSafety })} />
    <Hint>
      {enabled && <span role="status">{!status ? t('Checking phishing list…') : status.current ? t('Phishing list updated {date}.', { date: describe(new Date(status.checked!), new Date(), { inSentence: true }) }) : status.error ? t('No current phishing list is available. Link reputation checks are unavailable.') : t('Downloading phishing list…')}
        {status?.current && status.error && ` ${t('The last update failed; the previous list is still current.')}`}{' '}
      </span>}
      <a href="https://phishtank.org/terms.php" target="_blank" rel="noreferrer">{t('PhishTank terms')}</a>
    </Hint>
  </>
}
