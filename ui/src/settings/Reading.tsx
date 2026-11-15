import { useEffect, useState } from 'react'
import { call } from '../api'
import { Choice, Hint, Switch } from '../components/Controls'
import { languageName, t } from '../i18n'
import { shown, useKey } from '../keys'
import { imagesAllowedFrom, SetAside } from './Settings'
import type { LinkSafety } from '../../../server/api/trust.js'
import type { Settings } from '../../../server/api/settings.js'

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

      {Boolean(settings.appleTranslates?.length) && (
        <>
          <Choice
            label={t('Translate with')}
            value={settings.translator ?? 'apple'}
            options={[['apple', t('Apple')], ['ai', t('AI')]]}
            onChange={(translator) => onSave({ translator })}
          />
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

      <h3>{t('Privacy')}</h3>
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
      {enabled && <span role="status">{!status ? t('Checking phishing list…') : status.current ? t('Phishing list updated {date}.', { date: new Date(status.checked!).toLocaleString() }) : status.error ? t('No current phishing list is available. Link reputation checks are unavailable.') : t('Downloading phishing list…')}
        {status?.current && status.error && ` ${t('The last update failed; the previous list is still current.')}`}{' '}
      </span>}
      <a href="https://phishtank.org/terms.php" target="_blank" rel="noreferrer">{t('PhishTank terms')}</a>
    </Hint>
  </>
}
