import { Palette } from 'lucide-react'
import { Choice, Group, Hint, PictureChoice, Switch } from '../components/Controls'
import { t } from '../i18n'
import { ConversationLayout, Listing, OpenMail } from './Schematics'
import type { SectionEntry } from './sections'
import type { Appearance } from '../../../server/api/settings.js'
import { phrase } from '../../../server/text/i18n.ts'

export const appearanceSection: SectionEntry = {
  id: 'appearance',
  label: phrase('Appearance'),
  icon: Palette,
  find: [
    { label: phrase('Theme'), also: 'light dark' },
    { label: phrase('Turn HTML mail dark in the dark theme'), also: 'dark mode' },
    { label: phrase('Text size'), also: 'font small large schrift schriftgröße größe' },
    { label: phrase('Rows in the list'), also: 'density compact comfortable' },
    { label: phrase('Open mail'), also: 'reading pane preview right below' },
    { label: phrase('Messages in a conversation'), also: 'thread threaded tree branch lanes order reply' },
    { label: phrase('Conversations in the list'), also: 'thread outlook expand messages rows branch' },
    { label: phrase('All accounts in the sidebar'), also: 'unified' },
  ],
}

/**
 * Theme, dark HTML mail, text size, list density, where mail opens, conversation layout, and whether the sidebar has
 * All accounts (unavailable when `single`, with one account). Applied and saved on each change.
 */
export function AppearanceSettings({ appearance, single, onChange }: { appearance: Appearance; single: boolean; onChange: (appearance: Appearance) => void }) {
  const set = (change: Appearance) => onChange({ ...appearance, ...change })
  return (
    <div className="appearance">
      <h2>{t('Appearance')}</h2>

      <Group>
        <Choice
          label={t('Theme')}
          value={appearance.theme ?? 'system'}
          options={[
            ['system', t('System')],
            ['light', t('Light')],
            ['dark', t('Dark')],
          ]}
          onChange={(theme) => set({ theme })}
        />
        <Switch label={t('Turn HTML mail dark in the dark theme')} checked={appearance.darkMail !== false} onChange={(darkMail) => set({ darkMail })} />
        <Choice
          label={t('Text size')}
          value={appearance.textSize ?? 'medium'}
          options={[
            ['small', t('Small')],
            ['medium', t('Medium')],
            ['large', t('Large')],
          ]}
          onChange={(textSize) => set({ textSize })}
        />
        <Choice
          label={t('Rows in the list')}
          value={appearance.density ?? 'comfortable'}
          options={[
            ['comfortable', t('Comfortable')],
            ['compact', t('Compact')],
          ]}
          onChange={(density) => set({ density })}
        />
      </Group>

      <Group title={t('Layout')}>
        <PictureChoice
          label={t('Open mail')}
          value={appearance.readingPane ?? 'off'}
          options={[
            ['off', t('In place of the list'), <OpenMail where="off" />],
            ['right', t('To the right of the list'), <OpenMail where="right" />],
            ['below', t('Below the list'), <OpenMail where="below" />],
          ]}
          onChange={(readingPane) => set({ readingPane })}
        />
        <PictureChoice
          label={t('Messages in a conversation')}
          value={appearance.conversation ?? 'time'}
          options={[
            ['time', t('By time'), <ConversationLayout layout="time" />],
            ['tree', t('As a tree'), <ConversationLayout layout="tree" />],
            ['lanes', t('In lanes'), <ConversationLayout layout="lanes" />],
          ]}
          onChange={(conversation) => set({ conversation })}
        />
        <PictureChoice
          label={t('Conversations in the list')}
          value={appearance.listing ?? 'row'}
          options={[
            ['row', t('A row each'), <Listing listing="row" />],
            ['messages', t('With their messages'), <Listing listing="messages" />],
          ]}
          onChange={(listing) => set({ listing })}
        />
        {appearance.listing === 'messages' && <Hint>{t('→ and ← open and fold a conversation.')}</Hint>}
        <Switch label={t('All accounts in the sidebar')} checked={!single && appearance.allAccounts !== false} disabled={single} onChange={(allAccounts) => set({ allAccounts })} />
      </Group>
    </div>
  )
}
