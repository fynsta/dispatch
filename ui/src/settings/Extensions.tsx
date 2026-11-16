import { Puzzle } from 'lucide-react'
import { Group, Hint, Switch } from '../components/Controls'
import { t } from '../i18n'
import type { SectionEntry } from './sections'
import type { Extension } from '../../../server/api/extensions.js'
import { phrase } from '../../../server/text/i18n.ts'

export const extensionsSection: SectionEntry = {
  id: 'extensions',
  label: phrase('Extensions'),
  icon: Puzzle,
  find: [{ label: phrase('Extensions'), also: 'plugins add-ons clean up' }],
}

/** Settings → Extensions: a switch for each extension found, with what it does. */
export function ExtensionSettings({ extensions, onTurn }: { extensions: Extension[]; onTurn: (id: string, on: boolean) => void }) {
  return (
    <div className="extension-settings">
      <h2>{t('Extensions')}</h2>
      <Group hint={t('An extension can read and change all your mail. Turn on only those you trust.')}>
        {extensions.flatMap((extension) => [
          <Switch key={extension.id} label={extension.name} checked={extension.on} onChange={(on) => onTurn(extension.id, on)} />,
          extension.description && <Hint key={`${extension.id}-about`}>{extension.description}</Hint>,
        ])}
      </Group>
    </div>
  )
}
