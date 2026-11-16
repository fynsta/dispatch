import { Download, Upload, Wrench } from 'lucide-react'
import { useRef, useState, type ChangeEvent } from 'react'
import { call, settingsFileUrl } from '../api'
import { Choice, Group } from '../components/Controls'
import { t, tn } from '../i18n'
import { ExportMail } from './ExportMail'
import type { SectionEntry } from './sections'
import type { Account } from '../../../server/api/accounts.js'
import type { Settings, SettingsImported } from '../../../server/api/settings.js'
import { phrase } from '../../../server/text/i18n.ts'

export const advancedSection: SectionEntry = {
  id: 'advanced',
  label: phrase('Advanced'),
  icon: Wrench,
  find: [
    { label: phrase('Keep the text and HTML of mail for'), also: 'offline copy disk space cache storage' },
    { label: phrase('Settings file'), also: 'export import backup new mac move computer' },
  ],
}

/** How long the text and HTML of mail stay in the local copy, in days; 0 keeps everything. */
const KEEP_MAIL: [number, string][] = [[90, phrase('3 months')], [180, phrase('6 months')], [365, phrase('12 months')], [730, phrase('2 years')], [0, phrase('All')]]
const KEEP_ORIGINALS: [number, string][] = [[0, phrase('Off')], [30, phrase('1 month')], [90, phrase('3 months')], [365, phrase('12 months')]]

/**
 * Advanced: how much mail the local copy keeps (disk space in exchange for offline reading and search), settings file
 * import/export and mail export.
 */
export function AdvancedSettings({
  settings,
  accounts,
  onSave,
  canExport = false,
  exporting: openAtExport = false,
  onImported,
}: {
  settings: Settings
  accounts: Account[]
  onSave: (changes: Partial<Settings>) => void
  /** Whether the app can ask for an export folder: in the app. */
  canExport?: boolean
  /** Whether to open directly at Export mail (⌘K → Export mail and backup). */
  exporting?: boolean
  onImported?: (shown: Settings) => void
}) {
  const [exporting, setExporting] = useState(openAtExport && canExport)
  if (exporting)
    return (
      <div className="advanced">
        <ExportMail accounts={accounts} onBack={() => setExporting(false)} />
      </div>
    )
  return (
    <div className="advanced">
      <h2>{t('Advanced')}</h2>

      <Group title={t('Storage')}>
        <Choice
          label={t('Keep the text and HTML of mail for')}
          value={settings.keepMail ?? 365}
          options={KEEP_MAIL.map(([days, text]) => [days, t(text)])}
          onChange={(keepMail) => onSave({ keepMail })}
        />
        <Choice
          label={t('Keep whole messages, with attachments, for')}
          value={settings.keepOriginals ?? 90}
          options={KEEP_ORIGINALS.map(([days, text]) => [days, t(text)])}
          onChange={(keepOriginals) => onSave({ keepOriginals })}
        />
      </Group>

      <Group title={t('Backup')}>
        <SettingsFile onImported={onImported} />
        {canExport && (
          <div className="stacked inline">
            <span>{t('Export mail')}</span>
            <button className="ghost" onClick={() => setExporting(true)}>
              {t('Export…')}
            </button>
          </div>
        )}
      </Group>
    </div>
  )
}

/**
 * Export and import of the settings as a file, for moving to another Mac. An import reports what it took and which
 * accounts it names that aren't here; their part is skipped until they are added and the file is imported again.
 */
function SettingsFile({ onImported }: { onImported?: (shown: Settings) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [imported, setImported] = useState<SettingsImported | null>(null)
  const file = useRef<HTMLInputElement>(null)

  async function importFile(e: ChangeEvent<HTMLInputElement>) {
    const chosen = e.target.files?.[0]
    e.target.value = ''
    if (!chosen) return
    setImported(null)
    setError(null)
    setBusy(true)
    try {
      const result = await call('POST /api/settings/file', { text: await chosen.text() })
      setImported(result)
      onImported?.(result.shown)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="stacked inline">
        <span>{t('Settings file')}</span>
        <span className="settings-file-actions">
          <button className="ghost" disabled={busy} onClick={() => file.current?.click()}>
            <Upload size={15} /> {t('Import')}
          </button>
          <a className="ghost" href={settingsFileUrl()} download={t('Dispatch settings.json')}>
            <Download size={15} /> {t('Export')}
          </a>
        </span>
        <input ref={file} type="file" accept=".json,application/json" hidden aria-label={t('Settings file')} onChange={importFile} />
      </div>
      {busy && (
        <p className="muted small">
          <span className="spinner inline" /> {t('Importing the settings…')}
        </p>
      )}
      {error && <div className="error">{error}</div>}
      {imported && (
        <div className="imported" role="status">
          {tn(imported.settings, 'Imported {n} setting.', 'Imported {n} settings.')}
          {imported.templates > 0 && ' ' + tn(imported.templates, 'Added {n} template.', 'Added {n} templates.')}
          {imported.feeds > 0 && ' ' + tn(imported.feeds, 'Subscribed to {n} feed.', 'Subscribed to {n} feeds.')}
          {imported.missing.length > 0 && (
            <>
              {' ' + t('What is of these accounts was left out, as they aren’t here. Add them, then import the file again:')}
              <ul>
                {imported.missing.map((address) => (
                  <li key={address}>{address}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </>
  )
}
