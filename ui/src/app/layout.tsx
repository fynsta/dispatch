import { classes } from '../classes'
import { ArrowLeft, ArrowRight, Command as CommandIcon, Settings } from 'lucide-react'
import type { CSSProperties } from 'react'
import { t } from '../i18n'
import { blurFocused } from '../focusBack'
import { SCOPE_PLACEHOLDERS } from '../search/results'
import { poppedOut } from '../api'
import { SearchField } from '../mail/SearchField'
import { splittable } from '../mail/searches'
import { ZonesProvider } from '../calendar/zones'
import { SearchButton } from '../components/SearchButton'
import { Rail } from '../components/Rail'
import { Sash } from '../components/Sash'
import { SectionHeads } from '../components/SectionHead'
import { Keys } from '../keys'
import { mac } from '../platform'
import { Action } from '../components/Action'
import { actionOf, type ActionScope } from './actions'
import { actionButton, composeButton, headerBar, sidebarSwitch } from './toolbars'
import { sectionBadges } from './badges'
import { StatusChip } from './StatusChip'
import { placeOf } from './sections'
import { sectionSidebar, type SidebarScope } from './sidebars'
import { besidePane } from './panes'
import type { AppScope } from './scope'
import type * as React from 'react'

export function AppLayout(scope: AppLayoutScope) {
  const { keymap } = scope.data
  const { overlays } = scope
  const { sizeOf, sidebarWidth, listWidth, listHeight } = scope.space
  const { dropping, filesOver } = scope.fileDrop
  return (
    <Keys.Provider value={keymap}>
    <ZonesProvider settings={scope.data.settings} onSave={scope.data.saveSettings}>
    <div
      className={classes('app', mac && navigator.userAgent.includes('Electron') && 'electron', poppedOut && 'popped-out', sizeOf('sidebar') === 0 && 'sidebar-hiding', filesOver && 'taking-files')}
      {...dropping}
      style={
        {
          '--sidebar-width': `${sidebarWidth}px`,
          '--list-width': `${listWidth}px`,
          '--list-height': `${listHeight}px`,
          '--person-width': `${sizeOf('person')}px`,
          '--day-width': `${sizeOf('day')}px`,
          '--tasks-width': `${sizeOf('tasks')}px`,
        } as CSSProperties
      }
    >
      <SectionHeads>
        {windowBar(scope)}
        <div className="app-body">
          {railPane(scope)}
          {sidebarPane(scope)}
          <div className="content">
            {headerBar(scope)}
            {besidePane(scope)}
          </div>
        </div>
      </SectionHeads>
      {overlays}
    </div>
    </ZonesProvider>
    </Keys.Provider>
  )
}

function railPane(scope: AppLayoutScope) {
  const { k, desktop } = scope.data
  const { openSettings, overlay } = scope.screen
  const { draggedOne, markDone } = scope.triage
  const { inWindow } = scope.windows
  const { turnSection, moveSection } = scope.settingsOps
  const { tasks, sections, section } = scope
  const { openSection } = scope.history
  if (poppedOut) return null
  const badges = sectionBadges(scope)
  const settingsOpen = overlay?.name === 'settings'
  return (
    <Rail
      items={sections.map(({ id, label, icon, shortcut }, i) => {
        return {
          id,
          label: t(label),
          icon,
          keys: k(`section-${i + 1}`) ?? k(shortcut),
          badge: badges[id],
          current: id === section && !settingsOpen,
          open: () => openSection(id),
          inWindow: inWindow(placeOf(id)),
          takes: id === 'tasks' ? { fits: () => Boolean(draggedOne()), onDrop: () => tasks.taskFrom(draggedOne() ?? undefined, markDone) } : undefined,
          hide: id === 'mail' ? undefined : () => turnSection(id, false),
        }
      })}
      settings={{ icon: Settings, keys: k('settings'), current: settingsOpen, open: () => openSettings('general') }}
      onMove={moveSection}
    />
  )
}

function sidebarPane(scope: AppLayoutScope) {
  const { sidebar, hideSidebar } = scope.side
  if (sidebar.hidden) return null
  return (
    <>
      {sectionSidebar(scope)}
      <Sash label="sidebar" sizes="before" {...scope.space.hidingSash('sidebar', () => hideSidebar(true))} />
    </>
  )
}

function windowBar(scope: AppLayoutScope) {
  if (poppedOut) return null
  return (
    <header className="window-bar">
      <div className="window-bar-start">
        {sidebarSwitch(scope)}
        {actionButton(scope, 'go-back', <ArrowLeft size={18} />, 'window-bar-history')}
        {actionButton(scope, 'go-ahead', <ArrowRight size={18} />, 'window-bar-history')}
      </div>
      {searchBox(scope)}
      <div className="window-bar-end">
        <StatusChip
          offline={scope.data.outbox.offline.length > 0}
          cutOff={scope.data.outbox.cutOff}
          sending={scope.composer.sending}
          events={scope.calendar.calendarOn && scope.section !== 'calendar'}
          version={scope.calendar.calendarVersion}
          onOffline={() => scope.outboxOps.showWaiting()}
          onEvent={scope.calendar.showEvent}
        />
        <Action icon={<CommandIcon size={18} />} label={t('Commands')} keys={scope.data.k('palette')} onClick={() => scope.screen.setOverlay({ name: 'palette' })} />
        {composeButton(scope)}
      </div>
    </header>
  )
}

function searchBox(scope: AppLayoutScope) {
  const { k, settings } = scope.data
  const { view, search, searchText, setSearchText } = scope.looking
  const { searches, shownSaved, openSaved, saveSearch, splitOff, forgetRecent, removeSaved } = scope.saved
  const { asking, submitSearch, closeSearch } = scope.nav
  const { lone, inFeeds, inContacts, results } = scope
  if (lone) return <span />
  if (searchText === null) return <SearchButton label={inFeeds ? t('Search feeds') : t('Search')} keys={k('search')} onOpen={actionOf('search', scope).run} />
  const searching = Boolean(search || searchText.trim())
  return (
    <SearchField
      text={searchText}
      onText={setSearchText}
      asking={asking}
      placeholder={inFeeds ? t('Search feeds') : t(SCOPE_PLACEHOLDERS[results.scope])}
      scope={inFeeds ? undefined : { scope: results.scope, onScope: results.setScope }}
      found={scope.foundWhileTyping}
      onForget={forgetRecent}
      onRemove={removeSaved}
      searches={searches}
      recent={settings.recentSearches ?? []}
      shown={shownSaved}
      savable={!shownSaved && !inFeeds && !inContacts && searching}
      saveKey={k('save-search')}
      onSubmit={(text = searchText) => submitSearch(text)}
      onPick={(saved) => (openSaved(saved), blurFocused())}
      onSave={saveSearch}
      onSplit={splittable(view) && !inContacts && !shownSaved?.split && searching ? () => splitOff((searchText || search).trim()) : undefined}
      onClose={closeSearch}
    />
  )
}

export type AppLayoutScope = SidebarScope &
  ActionScope &
  Pick<
    AppScope,
    | 'composer' | 'files' | 'fileDrop' | 'list' | 'nav' | 'settingsOps' | 'space' | 'sections'
    | 'title' | 'subtitle' | 'lone' | 'arrived' | 'mailOnly' | 'answering'
    | 'picked' | 'labelling' | 'elsewhere' | 'inFeeds' | 'inContacts' | 'besideList'
    | 'pane' | 'feedIcons' | 'kb' | 'startAt' | 'safetyVersion' | 'mailVersion'
    | 'reader' | 'images' | 'removeInvite' | 'answeredInvite' | 'openMail' | 'results' | 'foundWhileTyping'
  > & { messageList: React.JSX.Element; overlays: React.JSX.Element; runShortcut: (id: string) => boolean }
