import { classes } from '../classes'
import { ArrowLeft, ArrowRight, Bell,BellOff, CalendarPlus, Check, CircleCheck, CirclePlus, ChevronDown, ChevronUp, Clock, Command as CommandIcon, FolderInput, Forward, Mail, MailOpen, PanelLeftClose, PanelLeftOpen, PanelRight, Reply, ReplyAll, Rss, Settings, ShieldAlert, SquareArrowOutUpRight, SquarePen, Star, Tag, Trash2, UserPlus } from 'lucide-react'
import type { CSSProperties } from 'react'
import { locale, t } from '../i18n'
import { roughly } from '../mail/threads'
import { blurFocused } from '../focusBack'
import { SCOPE_PLACEHOLDERS } from '../search/results'
import { focusedWindow } from '../api'
import { SearchField } from '../mail/SearchField'
import { splittable } from '../mail/searches'
import { ZonesProvider } from '../calendar/zones'
import { SearchButton } from '../components/SearchButton'
import { Rail } from '../components/Rail'
import { Sash } from '../components/Sash'
import { HeadSlot, SectionHead, SectionHeads } from '../components/SectionHead'
import { Keys, titled } from '../keys'
import { mac } from '../platform'
import { fitting, HeadMore, PickAll } from '../components/Toolbar'
import { Action } from '../components/Action'
import { actionOf, onConversations, type ActionScope, type ConversationActionId } from './actions'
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
      className={classes('app', mac && navigator.userAgent.includes('Electron') && 'electron', sizeOf('sidebar') === 0 && 'sidebar-hiding', filesOver && 'taking-files')}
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
  if (focusedWindow) return null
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
  if (focusedWindow) return null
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
          sending={scope.composer.sending}
          events={scope.calendar.calendarOn && scope.section !== 'calendar'}
          version={scope.calendar.calendarVersion}
          onOffline={() => scope.outboxOps.showWaiting()}
          onEvent={scope.calendar.showEvent}
        />
        <Action icon={<CommandIcon size={18} />} label={t('Commands')} keys={scope.data.k('palette')} onClick={() => scope.screen.setOverlay({ name: 'palette' })} />
      </div>
    </header>
  )
}

const sidebarSwitch = (scope: AppLayoutScope) => actionButton(scope, 'sidebar', scope.side.sidebar.hidden ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />)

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

function headerBar(scope: AppLayoutScope) {
  const { title, subtitle, section, lone, arrived } = scope
  const listed = section === 'mail' || section === 'feeds'
  return (
    <header ref={fitting} className="top">
      {focusedWindow && arrived && !lone && sidebarSwitch(scope)}
      <HeadSlot place="title" />
      {listed && !lone && <SectionHead title={title} subtitle={subtitle} />}
      {listed ? conversationActions(scope) : <HeadSlot place="actions" />}
      {headerTools(scope)}
    </header>
  )
}

function actionButton(scope: AppLayoutScope, id: string, icon: React.JSX.Element, className?: string) {
  const { label, available, run } = actionOf(id, scope)
  return <Action icon={icon} label={label} keys={scope.data.k(id)} disabled={!available} className={className} onClick={run} />
}

function conversationActions(scope: AppLayoutScope) {
  const { openThread } = scope.list
  const { tasks, mailOnly, labelling } = scope
  const list = scope.list.targets()
  const button = (id: ConversationActionId, icon: React.JSX.Element) => {
    const { label, available, run } = onConversations(id, list, scope.triage.acting)
    return <Action icon={icon} label={label} keys={scope.data.k(id)} disabled={!available} onClick={run} />
  }
  return (
    <div className="actions">
      {openThread ? !scope.lone && backToList(scope) : pickedInList(scope)}
      {mailOnly && button('done', <Check size={18} />)}
      {button('delete', <Trash2 size={18} />)}
      {mailOnly && button('snooze', <Clock size={18} />)}
      {button('star', <Star size={18} className={list.length && list.every((t) => t.starred) ? 'star' : undefined} />)}
      {openThread && mailOnly && tasks.tasksOn && button('task', <CircleCheck size={18} />)}
      {button('read', list.some((t) => !t.seen) ? <MailOpen size={18} /> : <Mail size={18} />)}
      {mailOnly && (
        <span className="group occasional">
          <span className="divider" />
          {button('move', <FolderInput size={18} />)}
          {labelling && button('label', <Tag size={18} />)}
          {openThread && button('mute', list.every(scope.triage.isMuted) ? <Bell size={18} /> : <BellOff size={18} />)}
          {button('spam', <ShieldAlert size={18} />)}
        </span>
      )}
      {openThread && mailOnly && (
        <span className="group optional">
          <span className="divider" />
          {actionButton(scope, 'reply', <Reply size={18} />)}
          {actionButton(scope, 'reply-all', <ReplyAll size={18} />)}
          {actionButton(scope, 'forward', <Forward size={18} />)}
        </span>
      )}
    </div>
  )
}

function backToList(scope: AppLayoutScope) {
  const { alone, close } = scope.list
  return (
    <>
      <Action icon={<ArrowLeft size={18} />} label={alone ? t('Back') : t('Back to {folder}', { folder: scope.title })} keys={scope.data.k('back')} onClick={close} />
      <span className="divider" />
    </>
  )
}

function pickedInList(scope: AppLayoutScope) {
  const { all, threads, pickAll, setChecked, gathering } = scope.list
  const { picked } = scope
  return (
    <>
      <PickAll picked={picked} total={all ? all.length : threads.length} onPick={() => pickAll()} onClear={() => setChecked(new Set())} />
      {picked > 0 && <span className="picked">{gathering ? t('Selecting all…') : t('{n} selected', { n: picked })}</span>}
      <span className="divider" />
    </>
  )
}

function headerTools(scope: AppLayoutScope) {
  const { k, desktop } = scope.data
  const { openThread, alone } = scope.list
  const { elsewhere, lone } = scope
  const fresh = newAction(scope)
  return (
    <>
      <span className="spacer" />
      <HeadSlot place="controls" />
      {openThread && !elsewhere && (
        <div className="actions dispensable">
          {!lone && !alone && stepThroughList(scope)}
          {scope.people.personThread && actionButton(scope, 'person-panel', <PanelRight size={18} />)}
        </div>
      )}
      {desktop.windows && !focusedWindow && scope.windows.linkHere() && actionButton(scope, 'window-open', <SquareArrowOutUpRight size={18} />, 'dispensable')}
      <HeadMore />
      <button className="compose" title={titled(fresh.label, k(fresh.key))} aria-label={fresh.label} onClick={fresh.run}>
        {fresh.icon}
        <span className="main-label">{fresh.label}</span>
      </button>
    </>
  )
}

function stepThroughList(scope: AppLayoutScope) {
  const { k } = scope.data
  const { index, threads, unloaded, step, hasMore } = scope.list
  return (
    <>
      <span className="position">{t('{n} of {total}', { n: (index + 1).toLocaleString(locale()), total: roughly(threads.length + unloaded) })}</span>
      <Action icon={<ChevronUp size={18} />} label={t('Previous')} keys={k('previous')} disabled={index === 0} onClick={() => step(-1)} />
      <Action icon={<ChevronDown size={18} />} label={t('Next')} keys={k('next')} disabled={index === threads.length - 1 && !hasMore} onClick={() => step(1)} />
    </>
  )
}

function newAction(scope: AppLayoutScope) {
  const { section, inFeeds, people } = scope
  const { openThread } = scope.list
  const shortcut = (key: string) => ({ key, run: () => scope.runShortcut(key) })
  if (section === 'calendar') return { label: t('New event'), icon: <CalendarPlus size={17} />, ...shortcut('calendar-new') }
  if (section === 'tasks') return { label: t('New task'), icon: <CirclePlus size={17} />, ...shortcut('task-new') }
  if (section === 'people' && !openThread) return { ...actionOf('people-new', scope), key: 'people-new', icon: people.markedPeople.length || people.shownGroup ? <SquarePen size={17} /> : <UserPlus size={17} /> }
  if (inFeeds && !openThread) return { label: t('Subscribe'), icon: <Rss size={17} />, ...shortcut('compose') }
  return { label: t('Compose'), icon: <SquarePen size={17} />, ...shortcut('compose') }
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
