import { Download, Wrench } from 'lucide-react'
import { useState } from 'react'
import { call, settingsFileUrl } from '../api'
import { Choice, Group } from '../components/Controls'
import { t, tn } from '../i18n'
import { ExportMail } from './ExportMail'
import { useSettingsUndo } from './undoing'
import { useImport } from './useImport'
import type { SectionEntry } from './sections'
import type { Account } from '../../../server/api/accounts.ts'
import type { Settings, SettingsChange, ShownSettings } from '../../../server/api/settings.ts'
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

const KEEP_MAIL: [number, string][] = [[90, phrase('3 months')], [180, phrase('6 months')], [365, phrase('12 months')], [730, phrase('2 years')], [0, phrase('All')]]
const KEEP_ORIGINALS: [number, string][] = [[0, phrase('Off')], [30, phrase('1 month')], [90, phrase('3 months')], [180, phrase('6 months')], [365, phrase('12 months')]]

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
  onSave: (changes: SettingsChange) => void
  canExport?: boolean
  exporting?: boolean
  onImported?: (shown: ShownSettings) => void
}) {
  const originals = KEEP_ORIGINALS.filter(([days]) => !settings.keepMail || days <= settings.keepMail)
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
          value={settings.keepMail}
          options={KEEP_MAIL.map(([days, text]) => [days, t(text)])}
          onChange={(keepMail) => onSave({ keepMail })}
        />
        <Choice
          label={t('Keep whole messages, with attachments, for')}
          value={Math.min(settings.keepOriginals, originals.at(-1)![0])}
          options={originals.map(([days, text]) => [days, t(text)])}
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

function SettingsFile({ onImported }: { onImported?: (shown: ShownSettings) => void }) {
  const { cannotUndo } = useSettingsUndo()
  const { busy, error, imported, button } = useImport({ label: t('Import…'), kind: t('Settings file'), accept: '.json,application/json' }, async (text) => {
    const result = await cannotUndo(call('POST /api/settings/file', { text }))
    onImported?.(result.shown)
    return result
  })

  return (
    <>
      <div className="stacked inline">
        <span>{t('Settings file')}</span>
        <span className="settings-file-actions">
          {button}
          <a className="ghost" href={settingsFileUrl()} download={t('Dispatch settings.json')}>
            <Download size={15} /> {t('Export')}
          </a>
        </span>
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
              {' ' + t('Settings for these accounts were skipped. Add the accounts, then import the file again:')}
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
