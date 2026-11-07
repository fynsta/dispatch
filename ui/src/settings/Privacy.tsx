import { useEffect, useState } from 'react'
import { call } from '../api'
import { Choice, Hint, Switch } from '../components/Controls'
import { t } from '../i18n'
import { SetAside } from './Settings'
import type { LinkSafety } from '../../../server/api/trust.js'
import type { Settings } from '../../../server/api/settings.js'

/** What mail may learn about reading it (images, read receipts), and checking its links against PhishTank. Saved on each change. */
export function PrivacySettings({ settings, onSave }: { settings: Settings; onSave: (changes: Partial<Settings>) => void }) {
  const images = settings.images ?? 'ask'
  const allowed = settings.imagesFrom ?? []
  return (
    <div className="privacy">
      <h2>{t('Privacy')}</h2>

      <Choice
        label={t('Images in mail')}
        value={images}
        options={[
          ['ask', t('Ask first')],
          ['always', t('Always show')],
        ]}
        onChange={(images) => onSave({ images })}
      />
      <Hint>{t('Trackers never load, even when images show.')}</Hint>
      {images === 'ask' && (
        <SetAside
          label={t('Images always shown from')}
          items={[...allowed].sort().map((sender) => [sender, sender.replace(/^@/, '')])}
          undo={t('Remove')}
          onUndo={(sender) => onSave({ imagesFrom: allowed.filter((s) => s !== sender) })}
        />
      )}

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
      <Hint>{t('When mail asks to know you opened it. Always still asks for mail not written to you, or answered elsewhere than it came from.')}</Hint>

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
    <Hint>{t('Downloads a public phishing list for local checks. Links from your mail are not sent to PhishTank. An unlisted link may still be unsafe.')}{' '}
      <a href="https://phishtank.org/terms.php" target="_blank" rel="noreferrer">{t('PhishTank terms')}</a>
    </Hint>
    {enabled && <Hint><span role="status">{!status ? t('Checking phishing list…') : status.current ? t('Phishing list updated {date}.', { date: new Date(status.checked!).toLocaleString() }) : status.error ? t('No current phishing list is available. Link reputation checks are unavailable.') : t('Downloading phishing list…')}
      {status?.current && status.error && ` ${t('The last update failed; the previous list is still current.')}`}
    </span></Hint>}
  </>
}

