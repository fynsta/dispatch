import { ArrowLeft, ArrowRight, Bell, BellOff, CalendarPlus, Check, CircleCheck, CirclePlus, ChevronDown, ChevronUp, Clock, Command as CommandIcon, FolderInput, Forward, Mail, MailOpen, PanelLeftClose, PanelLeftOpen, PanelRight, Reply, ReplyAll, Rss, Settings, ShieldAlert, SquareArrowOutUpRight, SquarePen, Star, Tag, Trash2, UserPlus } from 'lucide-react'
import type { CSSProperties } from 'react'
import { t } from '../i18n'
import { phrase } from '../../../server/text/i18n.ts'
import type { SearchScope } from '../../../server/api/settings.js'
import { CalendarView } from '../calendar/CalendarView'
import { focusedWindow } from '../api'
import { FEEDS } from '../../../server/mail/listed.ts'
import { DayPanel } from '../calendar/DayPanel'
import { EventDetail } from '../calendar/EventDetail'
import { SearchField } from '../mail/SearchField'
import { splittable } from '../mail/searches'
import { Contacts } from '../people/Contacts'
import { withAll } from '../people/contactList'
import { PersonPanel } from '../people/PersonPanel'
import { PeoplePicked } from '../people/PeoplePicked'
import { EditContact } from '../people/EditContact'
import { PersonFoot, PersonInPeople } from '../people/PersonInPeople'
import { msOf } from '../../../server/text/dates.ts'
import { ZonesProvider } from '../calendar/zones'
import { Reader } from '../mail/Reader'
import { translatableOf } from '../ai/Translation'
import { SearchButton } from '../components/FindField'
import { Kept } from '../components/Kept'
import { Rail } from '../components/Rail'
import { Sash } from '../components/Sash'
import { HeadSlot, SectionHead, SectionHeads } from '../components/SectionHead'
import { Keys, titled } from '../keys'
import { mac } from '../platform'
import { labelsOn } from '../mail/threads'
import { isFeed } from '../mail/threadFacts'
import { namedInReader } from '../mail/folders'
import { fitting, HeadMore, PickAll } from '../components/Toolbar'
import { Action } from '../components/Action'
import { TasksView } from '../tasks/TasksView'
import { actionOf, onConversations, type ActionScope, type ConversationActionId } from './actions'
import { sectionBadges } from './badges'
import { StatusChip } from './StatusChip'
import { ResultPreview } from '../search/ResultPreview'
import { listOf, placeOf } from './sections'
import { sectionSidebar, type SidebarScope } from './sidebars'
import { CALENDAR_WIDTH, DAY_HIDE, LIST_HEIGHT_HIDE, LIST_HIDE, PERSON_HIDE, READER_BELOW_LIST, READER_BESIDE_LIST, SIDEBAR_HIDE, TASK_DETAIL_WIDTH } from './sizes'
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
      className={['app', mac && navigator.userAgent.includes('Electron') && 'electron', sizeOf('sidebar') === 0 && 'sidebar-hiding', filesOver && 'taking-files'].filter(Boolean).join(' ')}
      {...dropping}
      style={
        {
          '--sidebar-width': `${sidebarWidth}px`,
          '--list-width': `${listWidth}px`,
          '--list-height': `${listHeight}px`,
          '--person-width': `${sizeOf('person')}px`,
          '--day-width': `${sizeOf('day')}px`,
          '--event-width': `${sizeOf('event')}px`,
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
  const { showSection } = scope.looking
  const { draggedOne, markDone } = scope.triage
  const { linkOf, newWindow } = scope.windows
  const { turnSection, moveSection } = scope.settingsOps
  const { tasks, sections, section } = scope
  if (focusedWindow) return null
  const badges = sectionBadges(scope)
  const settingsOpen = overlay?.name === 'settings'
  return (
    <Rail
      items={sections.map((s, i) => {
        const { id } = s
        const link = desktop.windows ? linkOf(placeOf(id)) : undefined
        return {
          id: s.id,
          label: t(s.label),
          icon: s.icon,
          keys: k(`section-${i + 1}`) ?? k(s.shortcut),
          badge: badges[s.id],
          current: s.id === section && !settingsOpen,
          open: () => showSection(id),
          inWindow: link ? () => newWindow(link) : undefined,
          takes: s.id === 'tasks' ? { fits: () => Boolean(draggedOne()), onDrop: () => tasks.taskFrom(draggedOne() ?? undefined, markDone) } : undefined,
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
  const { hidingSash } = scope.space
  return (
    <>
      {!sidebar.hidden && (
        <>
        {sectionSidebar(scope)}
        <Sash label="sidebar" sizes="before" {...hidingSash('sidebar', SIDEBAR_HIDE, () => hideSidebar(true))} />
        </>
      )}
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
          onEvent={(o) => scope.calendar.showEvent(new Date(msOf(o.start)), o.id)}
        />
        <Action icon={<CommandIcon size={18} />} label={t('Commands')} keys={scope.data.k('palette')} onClick={() => scope.screen.setOverlay({ name: 'palette' })} />
      </div>
    </header>
  )
}

const PLACEHOLDERS: Record<SearchScope, string> = {
  all: phrase('Mail, events, tasks and people: from:, is:unread… or ? and words'),
  mail: phrase('Search mail, as in Gmail: from:, is:unread… or ? and words'),
  calendar: phrase('Search events: title:, in:, before:…'),
  tasks: phrase('Search tasks: is:open, in:, before:…'),
  people: phrase('Search people by name, address or organisation'),
}

const sidebarSwitch = (scope: AppLayoutScope) => actionButton(scope, 'sidebar', scope.side.sidebar.hidden ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />)

function searchBox(scope: AppLayoutScope) {
  const { k, settings } = scope.data
  const { view, search, searchText, setSearchText } = scope.looking
  const { openThread } = scope.list
  const { searches, shownSaved, openSaved, saveSearch, splitOff } = scope.saved
  const { asking, submitSearch, closeSearch } = scope.nav
  const { lone, inFeeds, inContacts, section, results } = scope
  if (lone) return <span />
  if (section === 'tasks' || (section === 'people' && !openThread)) return <HeadSlot place="search" />
  if (searchText === null) return <SearchButton label={inFeeds ? t('Search feeds') : t('Search')} keys={k('search')} onOpen={actionOf('search', scope).run} />
  return (
    <SearchField
      text={searchText}
      onText={setSearchText}
      asking={asking}
      placeholder={inFeeds ? t('Search feeds') : t(PLACEHOLDERS[results.scope])}
      scope={inFeeds ? undefined : { scope: results.scope, onScope: results.setScope }}
      searches={searches}
      recent={settings.recentSearches ?? []}
      shown={shownSaved}
      savable={!shownSaved && !inFeeds && !inContacts && Boolean(search || searchText.trim())}
      saveKey={k('save-search')}
      onSubmit={(text = searchText) => submitSearch(text)}
      onPick={(saved) => (openSaved(saved), (document.activeElement as HTMLElement)?.blur())}
      onSave={saveSearch}
      onSplit={splittable(view) && !inContacts && !shownSaved?.split && (search || searchText.trim()) ? () => splitOff((searchText || search).trim()) : undefined}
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
  const { k } = scope.data
  const { openThread, close, alone, all, threads, pickAll, setChecked, gathering, targets } = scope.list
  const { tasks, lone, title, picked, mailOnly, labelling } = scope
  const list = targets()
  const button = (id: ConversationActionId, icon: React.JSX.Element) => {
    const { label, available, run } = onConversations(id, list, scope.triage.acting)
    return <Action icon={icon} label={label} keys={k(id)} disabled={!available} onClick={run} />
  }
  return (
            <div className="actions">
              {openThread ? (
                !lone && (
                  <>
                    <Action icon={<ArrowLeft size={18} />} label={alone ? t('Back') : t('Back to {folder}', { folder: title })} keys={k('back')} onClick={close} />
                    <span className="divider" />
                  </>
                )
              ) : (
                <>
                  <PickAll picked={picked} total={all ? all.length : threads.length} onPick={() => pickAll()} onClear={() => setChecked(new Set())} />
                  {picked > 0 && <span className="picked">{gathering ? t('Selecting all…') : t('{n} selected', { n: picked })}</span>}
                  <span className="divider" />
                </>
              )}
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

function headerTools(scope: AppLayoutScope) {
  const { people } = scope
  const { k, desktop } = scope.data
  const { openThread, alone, index, threads, unloaded, step, hasMore } = scope.list
  const { linkHere } = scope.windows
  const { personThread } = people
  const { elsewhere, lone } = scope
  const fresh = newAction(scope)
  return (
    <>
          <span className="spacer" />
          <HeadSlot place="controls" />
          {openThread && !elsewhere && (
            <div className="actions dispensable">
              {!lone && !alone && (
                <>
                  <span className="position">
                    {t('{n} of {total}', { n: index + 1, total: threads.length + unloaded })}
                  </span>
                  <Action icon={<ChevronUp size={18} />} label={t('Previous')} keys={k('previous')} disabled={index === 0} onClick={() => step(-1)} />
                  <Action icon={<ChevronDown size={18} />} label={t('Next')} keys={k('next')} disabled={index === threads.length - 1 && !hasMore} onClick={() => step(1)} />
                </>
              )}
              {personThread && actionButton(scope, 'person-panel', <PanelRight size={18} />)}
            </div>
          )}
          {desktop.windows && !focusedWindow && linkHere() && actionButton(scope, 'window-open', <SquareArrowOutUpRight size={18} />, 'dispensable')}
          <HeadMore />
          <button className="compose" title={titled(fresh.label, k(fresh.key))} aria-label={fresh.label} onClick={fresh.run}>
            {fresh.icon}
            <span className="main-label">{fresh.label}</span>
          </button>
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

function besidePane(scope: AppLayoutScope) {
  const { openThread } = scope.list
  const { besideList, pane, messageList } = scope
  const { sizeOf, measured, cramped, squeezed, measureRoom, sash, hidingSash, room } = scope.space
  const [listSize, listHide, listMax] = pane === 'below' ? (['listHeight', LIST_HEIGHT_HIDE, room.height - READER_BELOW_LIST] as const) : (['list', LIST_HIDE, room.width - READER_BESIDE_LIST] as const)
  return (
        <div ref={measureRoom} className={['beside', besideList && `split ${pane}`, besideList && openThread && 'reading', measured && cramped && 'cramped', measured && squeezed && 'squeezed', sizeOf('person') === 0 && 'person-hiding', sizeOf('day') === 0 && 'day-hiding', (sizeOf('list') === 0 || sizeOf('listHeight') === 0) && 'list-hiding'].filter(Boolean).join(' ')}>
        <div className="panes">
        {besideList && (
          <main className="listed">
            <Kept shown={listOf(scope.section)} page={messageList} />
          </main>
        )}
        {besideList && (
          <Sash
            label="list"
            down={pane === 'below'}
            sizes="before"
            {...(openThread ? hidingSash(listSize, listHide, () => scope.settingsOps.placeReader('off'), listMax) : sash(listSize, listMax))}
          />
        )}
        {mainPane(scope)}
        </div>
        {sidePanels(scope)}
        </div>
  )
}

function mainPane(scope: AppLayoutScope) {
  const { calendar, tasks, people } = scope
  const { k } = scope.data
  const { openSettings } = scope.screen
  const { openThread } = scope.list
  const { searchAll } = scope.nav
  const { calendarView } = calendar
  const { taskData, tasksView } = tasks
  const { section, accounts, inContacts } = scope
  const { sash, measured, room } = scope.space
  const page = section === 'calendar' ? (
            <CalendarView ref={calendarView} calendars={calendar.calendars} accounts={accounts} version={calendar.calendarVersion} renamed={calendar.renamed} declinedHidden={calendar.declinedHidden} actions={calendar.dialogs.actions}
              pending={calendar.dialogs.pending}
              mode={calendar.calendarMode}
              onMode={calendar.setCalendarMode}
              onSettled={calendar.dialogs.settle}
              onManage={() => openSettings('calendars')}
              tasks={tasks.calendarTasks}
              eventSash={sash('event', measured ? room.width - CALENDAR_WIDTH : undefined)}
              onPerson={people.showPerson}
              onOpenMail={tasks.openTaskMail}
              onViewDay={calendar.setViewDay}
            />
          ) : section === 'tasks' ? (
            <TasksView
              ref={tasksView}
              data={taskData}
              renamed={tasks.renamed}
              accounts={accounts}
              actions={tasks.actions}
              mode={tasks.taskMode}
              onMode={tasks.setTaskMode}
              focus={tasks.taskFocus}
              onFocus={tasks.setTaskFocus}
              onDragging={tasks.setDraggedTasks}
              onOpenMail={tasks.openTaskMail}
              onPickList={tasks.chooseTaskList}
              listMenu={tasks.taskListMenu}
              sash={sash('tasks', measured ? room.width - TASK_DETAIL_WIDTH : undefined)}
              onSearchAll={searchAll}
              onPerson={people.showPerson}
            />
          ) : inContacts ? (
            <Contacts
              contacts={people.contacts}
              filter={people.contactFilter}
              shown={people.contactsShown}
              index={people.contactAt}
              field={people.contactField}
              finding={people.contactFinding}
              findKey={k('people-search')}
              onFinding={people.findContacts}
              onSearchAll={searchAll}
              onFilter={people.filterContacts}
              onSelect={people.pickContact}
              onOpen={(c) => people.searchWith(withAll(c))}
              onWriteGroup={people.writeToGroup}
              onMenu={(c, at) => people.openPersonMenu({ name: c.name, address: c.address, inGroup: c.inGroup }, at)}
              order={people.order}
              onOrder={people.showOrder}
              marked={people.marked}
              onMark={people.mark}
              group={people.shownGroup}
              onAddPeople={people.addPeople}
              onGroupMenu={people.openGroupMenu}
              onTakeOut={people.takeOut}
              duplicates={people.duplicates}
              onDuplicates={people.findDuplicates}
            />
          ) : (
            <Kept shown={openThread ? 'reader' : 'list'} page={listPage(scope)} drop={openThread ? [] : ['reader']} />
          )
  return (
    <main>
      <Kept shown={section} page={page} />
    </main>
  )
}

function listPage(scope: AppLayoutScope) {
  const { calendar, tasks, people, feedIcons } = scope
  const { settings, addToSetting, desktop, bodies, roleOf, folderLabelOf } = scope.data
  const { view, viewRole } = scope.looking
  const { openThread, openConversation } = scope.list
  const { reply, shownConversation, outgoingOf, editDraft } = scope.composer
  const { isMuted, shownLabels, discardDrafts, unsubscribe, openPage, readOnOpen } = scope.triage
  const { look, saveAttachments } = scope.files
  const { showLabel } = scope.nav
  const { dismissWarning } = scope.settingsOps
  const { calendarOn } = calendar
  const { isOwn } = people
  const { besideList, arrived, lone, kb, messageList, startAt, safetyVersion, reader, images, removeInvite, answeredInvite, openMail, results, accounts } = scope
  const labels = openThread ? shownLabels(openThread.accountId, labelsOn(openConversation ?? openThread.messages)) : []
  return besideList && results.other ? (
            <ResultPreview other={results.other} calendar={calendar} tasks={tasks} accounts={accounts} kb={kb} onPerson={people.showPerson} onClose={() => results.select(null)} />
          ) : openThread && !shownConversation ? (
            <div className="empty" />
          ) : openThread && shownConversation ? (
            <Reader
              key={openThread.id}
              startAt={startAt?.thread === openThread.id ? startAt.message : undefined}
              thread={openThread}
              conversation={shownConversation}
              sending={(m) => outgoingOf(m)?.state}
              isOwn={isOwn}
              bodies={bodies}
              safetyVersion={safetyVersion}
              images={images}
              dismissed={settings.dismissedWarnings ?? []}
              trustedSenders={settings.trustedSenders ?? []}
              onDismiss={dismissWarning}
              muted={isMuted(openThread)}
              labels={labels}
              onLabel={(path) => showLabel(openThread.accountId, path)}
              folderOf={isFeed(openThread) ? undefined : (m) => (namedInReader({ folder: m.folder, role: roleOf(m.accountId, m.folder) }, { folder: view.folder, role: viewRole, labels: labels.map((l) => l.name) }) ? folderLabelOf(m.accountId, m.folder) : undefined)}
              ai={settings.ai?.ready === true && !isFeed(openThread)}
              translator={translatableOf(settings)}
              untranslated={settings.untranslated}
              onUntranslated={(language) => addToSetting('untranslated', language)}
              alwaysTranslated={settings.alwaysTranslated}
              onAlwaysTranslated={(language) => addToSetting('alwaysTranslated', language)}
              voice={settings.voice}
              control={reader}
              onLoaded={(summary, message) => {
                people.copied(summary, message.cc)
                calendar.inviteRead(openThread.id, message.invite)
                if (!summary.seen) readOnOpen(summary)
              }}
              onReply={(kind, to) => reply(kind, false, to)}
              onDraft={(m, now) => editDraft(m, now, false, openThread)}
              onDiscard={(m) => discardDrafts([m])}
              quickLook={look}
              thumbnails={desktop.thumbnails}
              onSaveAll={saveAttachments}
              onFocused={people.focus}
              onPerson={isFeed(openThread) ? undefined : people.clicked}
              onFeed={(feed) => scope.looking.show({ account: FEEDS, folder: feed })}
              onPersonMenu={isFeed(openThread) ? undefined : (p, at) => !isOwn(p) && people.openPersonMenu(p, at)}
              onShowInvite={calendarOn ? calendar.showInvite : undefined}
              onInvite={(invite) => calendar.inviteRead(openThread.id, invite)}
              onRemoveInvite={calendarOn ? removeInvite : undefined}
              onAnsweredInvite={answeredInvite}
              calendarVersion={calendar.calendarVersion}
              onUnsubscribe={() => unsubscribe([openThread])}
              feedIcons={feedIcons}
              onOpenLink={openPage}
              onOpenAs={desktop.open && mac ? openPage : undefined}
              opensBehind={settings.feedsBehind === true}
              onOpenMail={(messageId) => openMail(messageId, openThread.accountId)}
              onShowEvent={calendarOn ? (start, id) => calendar.showEvent(new Date(start), id) : undefined}
              onAddEvents={calendarOn ? (drafts) => calendar.dialogs.actions.makeAll(drafts, openThread.accountId) : undefined}
              onSuggested={tasks.suggestedFor(openThread)}
              strip={tasks.stripOf(openThread)}
            />
          ) : besideList ? (
            <div className="empty">
              <span>{kb('open')} {t('Open the selected conversation here')}</span>
            </div>
          ) : arrived && !lone ? (
            messageList
          ) : (
            <div className="empty" />
          )
}

function sidePanels(scope: AppLayoutScope) {
  const { calendar, tasks, people } = scope
  const { openThread } = scope.list
  const { dayShown, setDayShown } = calendar
  const { personVisible, isOwn, shownPerson } = people
  const { accounts, inContacts, elsewhere } = scope
  const { squeezed, cramped, measured, sash, hidingSash, panelMax } = scope.space
  const meeting = calendar.calendarOn && !inContacts && !people.picked ? calendar.eventIn(openThread?.id) : null
  return (
    <>
        {personVisible && shownPerson && (inContacts ? !squeezed : !cramped || !measured) && (
          <Sash
            label="person panel"
            sizes="after"
            {...(inContacts ? sash('person', panelMax) : hidingSash('person', PERSON_HIDE, () => (people.setPersonOver(false), people.savePerson({ hidden: true })), panelMax))}
          />
        )}
        {inContacts && people.markedPeople.length > 1 ? (
          <PeoplePicked
            people={people.markedPeople}
            onWrite={() => people.writeToPeople(people.markedPeople)}
            onAddToGroup={() => people.addToGroup(people.markedPeople)}
            onNewGroup={() => people.newGroupOf(people.markedPeople)}
            onSearch={people.searchChosen}
            onClear={people.clearMarked}
          />
        ) : personVisible && shownPerson && meeting ? (
          <div className={['person', 'person-event-panel', people.personOver && 'over'].filter(Boolean).join(' ')}>
            <EventDetail
              id={meeting.id}
              color={meeting.color ?? 'var(--accent)'}
              version={calendar.calendarVersion}
              renamed={calendar.renamed}
              actions={calendar.dialogs.actions}
              onClose={people.hidePerson}
              onPerson={(address) => people.clicked({ address })}
              onOpenMail={tasks.openTaskMail}
            />
          </div>
        ) : personVisible && shownPerson && (
          <PersonPanel
            person={shownPerson}
            people={people.peopleHere}
            info={people.personInfo}
            rows={people.personRows}
            accounts={accounts}
            isOwn={isOwn}
            selected={people.personRow}
            over={people.personOver}
            always={inContacts}
            onPerson={(p) => people.pick(p.address!)}
            onWrite={() => people.writeToPerson()}
            onSearch={people.searchWith}
            onAllowed={people.askAgain}
            onMenu={(at) => people.openPersonMenu(shownPerson, at)}
            onClose={people.hidePerson}
            onOpen={people.openPersonRow}
            onCopy={people.copyAddress}
            quickLook={people.fileLook}
            onWriteTo={(address) => people.writeToPerson({ name: shownPerson.name, address })}
            onDone={(summary) => people.doneWith(summary, scope.triage.markDone)}
            onEdit={() => people.editPerson(shownPerson.address!.toLowerCase())}
            editor={people.editing && people.personInfo && <EditContact info={people.personInfo} onSave={(fields) => people.saveEdits(people.editing!, fields)} onCancel={people.stopEditing} />}
            after={
              inContacts &&
              people.personInfo && (
                <PersonFoot
                  info={people.personInfo}
                  groups={people.personGroups}
                  onGroup={(g) => people.showContacts('groups', g.id)}
                  onAddToGroup={people.canGroup ? () => people.addToGroup([shownPerson]) : undefined}
                  onStopSyncing={() => void people.stopSyncing(people.personInfo!.address, people.personInfo!.name)}
                />
              )
            }
          >
            {inContacts && people.personInfo && (
              <PersonInPeople
                info={people.personInfo}
                calendars={calendar.calendars}
                accounts={accounts}
                onEvent={(o) => calendar.showEvent(new Date(msOf(o.start)), o.id)}
                onSave={people.canSave(shownPerson.address!) ? () => people.saveShown() : undefined}
                onAddToContact={people.canAddToContact(shownPerson.address!) ? () => people.addShownToContact() : undefined}
                copyTo={people.copyShownTo}
                onCopy={(account) => void people.copyShown(account)}
                onKeepApart={() => void people.keepShownApart()}
              />
            )}
          </PersonPanel>
        )}
        {dayShown && !elsewhere && (!cramped || !measured) && (
          <Sash
            label="day"
            sizes="after"
            {...hidingSash('day', DAY_HIDE, () => setDayShown(null), panelMax)}
          />
        )}
        {dayShown && !elsewhere && (
          <DayPanel
            day={dayShown}
            proposed={calendar.invitedIn(openThread?.id)}
            calendars={calendar.calendars}
            accounts={accounts}
            version={calendar.calendarVersion}
            renamed={calendar.renamed}
            declinedHidden={calendar.declinedHidden}
            actions={calendar.dialogs.actions}
            pending={calendar.dialogs.pending}
            onSettled={calendar.dialogs.settle}
            onDay={setDayShown}
            onClose={() => setDayShown(null)}
            tasks={tasks.calendarTasks}
            onPerson={people.showPerson}
            onOpenMail={tasks.openTaskMail}
          />
        )}
    </>
  )
}

type AppLayoutScope = SidebarScope &
  ActionScope &
  Pick<
    AppScope,
    | 'composer' | 'files' | 'fileDrop' | 'list' | 'nav' | 'settingsOps' | 'space' | 'sections'
    | 'title' | 'subtitle' | 'lone' | 'arrived' | 'mailOnly' | 'answering'
    | 'picked' | 'labelling' | 'elsewhere' | 'inFeeds' | 'inContacts' | 'besideList'
    | 'pane' | 'feedIcons' | 'kb' | 'startAt' | 'safetyVersion'
    | 'reader' | 'images' | 'removeInvite' | 'answeredInvite' | 'openMail' | 'results'
  > & { messageList: React.JSX.Element; overlays: React.JSX.Element; runShortcut: (id: string) => boolean }
