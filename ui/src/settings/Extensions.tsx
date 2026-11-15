import { Hint, Switch } from '../components/Controls'
import { t } from '../i18n'
import type { Extension } from '../../../server/api/extensions.js'

/** Settings → Extensions: a switch for each extension found, with what it does. */
export function ExtensionSettings({ extensions, onTurn }: { extensions: Extension[]; onTurn: (id: string, on: boolean) => void }) {
  return (
    <div className="extension-settings">
      <h2>{t('Extensions')}</h2>
      <Hint>{t('An extension can read and change all your mail. Turn on only those you trust.')}</Hint>
      {extensions.map((extension) => (
        <div key={extension.id} className="extension-settings-row">
          <Switch label={extension.name} checked={extension.on} onChange={(on) => onTurn(extension.id, on)} />
          {extension.description && <p className="muted small">{extension.description}</p>}
        </div>
      ))}
    </div>
  )
}
