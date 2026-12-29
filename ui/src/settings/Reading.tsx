import { BookOpen } from 'lucide-react'
import { useState } from 'react'
import { useCalled } from '../useCalled'
import { Choice, Group, Hint, Switch } from '../components/Controls'
import { languageName, t } from '../i18n'
import { keyOrDash, useKey } from '../keys'
import { describe } from '../times'
import { SetAside } from './SetAside'
import { translatableOf } from '../ai/Translation'
import type { SectionEntry } from './sections'
import type { LinkSafety } from '../../../server/api/trust.ts'
import type { Settings, SettingsChange, ShownSettings } from '../../../server/api/settings.ts'
import { phrase } from '../../../server/text/i18n.ts'
import { SECOND_MS } from '../../../server/text/dates.ts'

const imagesAllowedFrom = (settings: Settings) => (settings.images === 'ask' ? settings.imagesFrom : [])

export const readingSection: SectionEntry = {
  id: 'reading',
  label: phrase('Reading'),
  icon: BookOpen,
  find: [
    { label: phrase('Mark mail read'), also: 'unread' },
    { label: phrase('List mail'), also: 'order sort oldest newest first reverse' },
    { label: phrase('Done in the person panel'), also: 'archive answered' },
    { label: phrase('Translate with'), also: 'translate translation apple ai on device', when: (s) => s.appleTranslates.length > 0 },
    { label: phrase('Not offered to translate'), also: 'translate translation languages read', when: (s) => Boolean(s.untranslated.length) },
    { label: phrase('Always translated'), also: 'translate translation languages automatic', when: (s) => Boolean(s.alwaysTranslated.length) },
    { label: phrase('Images in mail'), also: 'privacy remote pictures load show block tracking pixels trackers' },
    { label: phrase('Images always shown from'), also: 'privacy allowed senders domains remote pictures', when: (s) => imagesAllowedFrom(s).length > 0 },
    { label: phrase('Read receipts'), also: 'privacy receipt disposition notification mdn return opened' },
    { label: phrase('Check links against PhishTank'), also: 'privacy phishing malicious unsafe links reputation safety' },
  ],
}

export function ReadingSettings({ settings, onSave }: { settings: ShownSettings; onSave: (changes: SettingsChange) => void }) {
  const key = useKey()
  const readKey = key('read')
  const allowed = imagesAllowedFrom(settings)
  return (
    <div className="reading">
      <h2>{t('Reading')}</h2>

      <Group>
        <Choice
          label={t('Mark mail read')}
          value={settings.markRead}
          options={[
            ['open', t('When it opens')],
            ['later', t('After 3 seconds')],
            ['never', readKey ? t('Only with {key}', { key: readKey }) : t('Only from {palette}', { palette: keyOrDash(key('palette')) })],
          ]}
          onChange={(markRead) => onSave({ markRead })}
        />
        <Choice
          label={t('List mail')}
          value={settings.listOrder}
          options={[
            ['newest', t('Newest first')],
            ['oldest', t('Oldest first')],
          ]}
          onChange={(listOrder) => onSave({ listOrder })}
        />
        <Choice
          label={t('Done in the person panel')}
          value={settings.answerDone}
          options={[
            ['keep', t('Leaves the message in the inbox')],
            ['archive', t('Archives it')],
          ]}
          onChange={(answerDone) => onSave({ answerDone })}
        />
      </Group>

      {Boolean(settings.appleTranslates.length || settings.untranslated.length || settings.alwaysTranslated.length) && (
        <Group title={t('Translation')}>
          {Boolean(settings.appleTranslates.length) && (
            <>
              <Choice label={t('Translate with')} value={translatableOf(settings).by} options={[['apple', t('Apple')], ['ai', t('AI')]]} onChange={(translator) => onSave({ translator })} />
              {settings.translator === 'ai' && !settings.ai.ready && <Hint>{t('Set up AI in Settings → AI to translate with it.')}</Hint>}
            </>
          )}
          <SetAside
            label={t('Not offered to translate')}
            items={settings.untranslated.map((tag) => [tag, languageName(tag)])}
            undo={t('Offer again')}
            onUndo={(tag) => onSave({ untranslated: settings.untranslated.filter((one) => one !== tag) })}
          />
          <SetAside
            label={t('Always translated')}
            items={settings.alwaysTranslated.map((tag) => [tag, languageName(tag)])}
            undo={t('Stop')}
            onUndo={(tag) => onSave({ alwaysTranslated: settings.alwaysTranslated.filter((one) => one !== tag) })}
          />
        </Group>
      )}

      <Group title={t('Privacy')}>
        <Choice
          label={t('Images in mail')}
          value={settings.images}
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
          value={settings.receipts}
          options={[
            ['ask', t('Ask each time')],
            ['always', t('Always send')],
            ['never', t('Never send')],
          ]}
          onChange={(receipts) => onSave({ receipts })}
        />
        <LinkSafetySetting enabled={settings.linkSafety} onSave={onSave} />
      </Group>
    </div>
  )
}

function LinkSafetySetting({ enabled, onSave }: { enabled: boolean; onSave: (changes: SettingsChange) => void }) {
  const [status, setStatus] = useState<Pick<LinkSafety, 'current' | 'error' | 'checked' | 'expires'> | null>(null)
  useCalled('GET /api/link-safety', enabled ? [] : null, [enabled], setStatus, {
    every: 15 * SECOND_MS,
    failed: () => setStatus({ current: false, error: true, checked: null, expires: null }),
  })
  return <>
    <Switch label={t('Check links against PhishTank')} checked={enabled} onChange={(linkSafety) => onSave({ linkSafety })} />
    <Hint>
      {enabled && <span role="status">{!status ? t('Checking phishing list…') : status.current ? t('Phishing list updated {date}.', { date: describe(new Date(status.checked!), new Date(), { inSentence: true }) }) : status.error ? t('No phishing list yet, so links aren’t checked.') : t('Downloading phishing list…')}
        {status?.current && status.error && ` ${t('The last update failed; the previous list is still current.')}`}{' '}
      </span>}
      <a href="https://phishtank.org/terms.php" target="_blank" rel="noreferrer">{t('PhishTank terms')}</a>
    </Hint>
  </>
}
