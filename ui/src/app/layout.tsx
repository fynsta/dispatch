import { ArrowLeft, Bell, BellOff, Check, CircleCheck, ChevronDown, ChevronUp, Clock, Command as CommandIcon, FolderInput, Forward, Mail, MailOpen, PanelLeftOpen, PanelRight, Reply, ReplyAll, Search, Settings, ShieldAlert, SquareArrowOutUpRight, Star, Tag, Trash2 } from 'lucide-react'
import type { CSSProperties } from 'react'
import { t, tn } from '../i18n'
import { CalendarView } from '../calendar/CalendarView'
import { FEEDS, focusedWindow } from '../api'
import { DayPanel } from '../calendar/DayPanel'
import { SearchField } from '../mail/SearchField'
import { splittable } from '../mail/searches'
import { Contacts, withAll } from '../people/Contacts'
import { PersonPanel } from '../people/PersonPanel'
import { PeoplePicked } from '../people/PeoplePicked'
import { EditContact } from '../people/EditContact'
import { PersonFoot, PersonInPeople } from '../people/PersonInPeople'
import { msOf } from '../calendar/calendar'
import { ZonesProvider } from '../calendar/zones'
import { Reader } from '../mail/Reader'
import { translatableOf } from '../ai/Translation'
import { Kept } from '../components/Kept'
import { Rail } from '../components/Rail'
import { Sash } from '../components/Sash'
import { HeadSlot, SectionHead, SectionHeads } from '../components/SectionHead'
import { Keys, titled } from '../keys'
import { mac } from '../platform'
import { labelsOn, type Thread } from '../mail/threads'
import { Action, fitting, HeadMore, PickAll } from '../mail/Toolbar'
import { TaskStrip, TasksView } from '../tasks/TasksView'
import { sectionBadges } from './badges'
import { listOf, placeOf, SECTIONS } from './sections'
import { sectionSidebar, type SidebarScope } from './sidebars'
import { CALENDAR_WIDTH, DAY_HIDE, LIST_HEIGHT_HIDE, LIST_HIDE, PERSON_HIDE, READER_BELOW_LIST, READER_BESIDE_LIST, SIDEBAR_HIDE, SIZES, TASK_DETAIL_WIDTH } from './sizes'
import { mailOf } from './useTasks'
import type { AppScope } from './scope'
import type * as React from 'react'

/** The window layout: rail, sidebar, list with the reader beside or below it (or the calendar, Tasks or People), side panels, sashes, and `overlays` on top. */
export function AppLayout(scope: AppLayoutScope) {
  const { keymap } = scope.data
  const { overlays } = scope
  const { sizeOf, listWidth, listHeight } = scope.space
  const { dropping, filesOver } = scope.fileDrop
  // A sidebar that was dragged down to nothing (the rail replaces it) reopens at its default width.
  const sidebarWidth = sizeOf('sidebar') > 0 && sizeOf('sidebar') < SIZES.sidebar[1] ? SIZES.sidebar[0] : sizeOf('sidebar')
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
      {railPane(scope)}
      {sidebarPane(scope)}
      <div className="content">
        <SectionHeads>
          {headerBar(scope)}
          {besidePane(scope)}
        </SectionHeads>
        {hintsFooter(scope)}
      </div>

      {overlays}
    </div>
    </ZonesProvider>
    </Keys.Provider>
  )
}

/** The section rail with badges; omitted in a window opened on a single item. */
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
          // Dropping a conversation on Tasks makes a task.
          takes: s.id === 'tasks' ? { fits: () => Boolean(draggedOne()), onDrop: () => tasks.taskFrom(draggedOne() ?? undefined, markDone) } : undefined,
          hide: id === 'mail' ? undefined : () => turnSection(id, false),
        }
      })}
      settings={{ icon: Settings, keys: k('settings'), current: settingsOpen, open: () => openSettings('general') }}
      onMove={moveSection}
    />
  )
}

/** The sidebar and its resize sash. */
function sidebarPane(scope: AppLayoutScope) {
  const { sidebar, hideSidebar } = scope.side
  const { sash, setDragged } = scope.space
  return (
    <>
      {!sidebar.hidden && (
        <>
        {sectionSidebar(scope)}
        <Sash
          label="sidebar"
          sizes="before"
          {...sash('sidebar')}
          snap={[{ below: SIDEBAR_HIDE, to: 0 }]}
          onDone={(size) => (size === 0 ? (setDragged({}), hideSidebar(true)) : sash('sidebar').onDone(size))}
        />
        </>
      )}
    </>
  )
}

/** The header: title, actions for the open conversation or the list, search and compose. */
function headerBar(scope: AppLayoutScope) {
  const { k } = scope.data
  const { openThread } = scope.list
  const { sidebar, toggleSidebar } = scope.side
  const { title, subtitle, section, lone, arrived } = scope
  const listed = section === 'mail' || section === 'feeds'
  return (
        <header ref={fitting} className="top">
          {sidebar.hidden && arrived && !lone && <Action icon={<PanelLeftOpen size={18} />} label={t('Show sidebar')} keys={k('sidebar')} onClick={toggleSidebar} />}
          <HeadSlot place="title" />
          {listed && !lone && <SectionHead title={title} subtitle={subtitle} />}
          {!listed ? <HeadSlot place="actions" /> : openThread ? threadActions(scope, openThread) : listActions(scope)}
          {headerTools(scope)}
        </header>
  )
}

/** Header actions for the open conversation. */
function threadActions(scope: AppLayoutScope, openThread: Thread) {
  const { tasks } = scope
  const { k } = scope.data
  const { close, alone } = scope.list
  const { isDoneless, markDone, mayMove, remove, snoozesHere, snooze, mayMark, star, toggleRead, chooseFolder, isGmail, chooseLabels, isMuted, isShared, toggleMute, spam } = scope.triage
  const { reply } = scope.composer
  const { tasksOn } = tasks
  const { lone, title, mailOnly, spamLabel, answering } = scope
  return (
            <div className="actions">
              {!lone && (
                <>
                  <Action icon={<ArrowLeft size={18} />} label={alone ? t('Back') : t('Back to {folder}', { folder: title })} keys={k('back')} onClick={close} />
                  <span className="divider" />
                </>
              )}
              {/* What's done most comes first; after the divider, what's done now and then. */}
              {mailOnly && <Action icon={<Check size={18} />} label={t('Done')} keys={k('done')} disabled={isDoneless(openThread)} onClick={() => markDone([openThread])} />}
              <Action icon={<Trash2 size={18} />} label={t('Delete')} keys={k('delete')} disabled={!mayMove([openThread])} onClick={() => remove([openThread], t('Deleted'))} />
              {mailOnly && <Action icon={<Clock size={18} />} label={t('Snooze')} keys={k('snooze')} disabled={!mayMove([openThread]) && !snoozesHere([openThread])} onClick={() => snooze([openThread])} />}
              <Action icon={<Star size={18} className={openThread.starred ? 'star' : undefined} />} label={t('Star')} keys={k('star')} disabled={!mayMark([openThread], 'starred')} onClick={() => star([openThread])} />
              {mailOnly && tasksOn && <Action icon={<CircleCheck size={18} />} label={t('Task')} keys={k('task')} onClick={() => tasks.taskFrom(openThread, markDone)} />}
              <Action icon={<Mail size={18} />} label={t('Mark unread')} keys={k('read')} disabled={!mayMark([openThread], 'seen')} onClick={() => toggleRead([{ ...openThread, seen: true }])} />
              {mailOnly && (
                <span className="group occasional">
                  <span className="divider" />
                  <Action icon={<FolderInput size={18} />} label={t('Move to folder')} keys={k('move')} disabled={!mayMove([openThread])} onClick={() => chooseFolder([openThread])} />
                  {isGmail(openThread.accountId) && <Action icon={<Tag size={18} />} label={t('Label')} keys={k('label')} onClick={() => chooseLabels([openThread])} />}
                  <Action
                    icon={isMuted(openThread) ? <Bell size={18} /> : <BellOff size={18} />}
                    label={isMuted(openThread) ? t('Unmute') : t('Mute')}
                    keys={k('mute')}
                    disabled={!mayMove([openThread]) || isShared([openThread])}
                    onClick={() => toggleMute([openThread])}
                  />
                  <Action icon={<ShieldAlert size={18} />} label={spamLabel} keys={k('spam')} disabled={!mayMove([openThread])} onClick={() => spam([openThread])} />
                </span>
              )}
              {/* A narrow window keeps R, A and F, and the reply below the conversation. */}
              {mailOnly && (
                <span className="group optional">
                  <span className="divider" />
                  <Action icon={<Reply size={18} />} label={t('Reply')} keys={k('reply')} onClick={() => reply('reply', false, answering())} />
                  <Action icon={<ReplyAll size={18} />} label={t('Reply all')} keys={k('reply-all')} onClick={() => reply('all', false, answering())} />
                  <Action icon={<Forward size={18} />} label={t('Forward')} keys={k('forward')} onClick={() => reply('forward', false, answering())} />
                </span>
              )}
            </div>
  )
}

/** Header actions for the conversations in the list: selected, or under the cursor. */
function listActions(scope: AppLayoutScope) {
  const { k } = scope.data
  const { viewRole } = scope.looking
  const { all, threads, pickAll, setChecked, gathering, current } = scope.list
  const { isDoneless, markDone, mayMove, remove, snoozesHere, snooze, mayMark, star, toggleRead, chooseFolder, chooseLabels, spam } = scope.triage
  const { picked, mailOnly, listed, marksRead, labelling, spamLabel } = scope
  return (
            <div className="actions">
              <PickAll picked={picked} total={all ? all.length : threads.length} onPick={() => pickAll()} onClear={() => setChecked(new Set())} />
              {/* Until every conversation of the folder or search has come, ⌘A's count would be only the loaded ones. */}
              {picked > 0 && <span className="picked">{gathering ? t('Selecting all…') : t('{n} selected', { n: picked })}</span>}
              <span className="divider" />
              {/* In Drafts, Sent, Done, Spam or Trash, or with only such mail picked, there is nothing to mark done. */}
              {mailOnly && <Action icon={<Check size={18} />} label={t('Done')} keys={k('done')} disabled={!current || ['drafts', 'sent', 'all', 'archive', 'spam', 'trash'].includes(viewRole ?? '') || listed.every(isDoneless)} onClick={() => markDone(listed)} />}
              <Action icon={<Trash2 size={18} />} label={t('Delete')} keys={k('delete')} disabled={!current || !mayMove(listed)} onClick={() => remove(listed, tn(listed.length, 'Deleted', '{n} deleted'))} />
              {mailOnly && <Action icon={<Clock size={18} />} label={t('Snooze')} keys={k('snooze')} disabled={!current || (!mayMove(listed) && !snoozesHere(listed))} onClick={() => snooze(listed)} />}
              <Action icon={<Star size={18} className={listed.length && listed.every((t) => t.starred) ? 'star' : undefined} />} label={t('Star')} keys={k('star')} disabled={!current || !mayMark(listed, 'starred')} onClick={() => star(listed)} />
              <Action
                icon={marksRead ? <MailOpen size={18} /> : <Mail size={18} />}
                label={marksRead ? t('Mark read') : t('Mark unread')}
                keys={k('read')}
                disabled={!current || !mayMark(listed, 'seen')}
                onClick={() => toggleRead(listed)}
              />
              {mailOnly && (
                <span className="group occasional">
                  <span className="divider" />
                  <Action icon={<FolderInput size={18} />} label={t('Move to folder')} keys={k('move')} disabled={!current || !mayMove(listed)} onClick={() => chooseFolder(listed)} />
                  {labelling && <Action icon={<Tag size={18} />} label={t('Label')} keys={k('label')} disabled={!current} onClick={() => chooseLabels(listed)} />}
                  <Action icon={<ShieldAlert size={18} />} label={spamLabel} keys={k('spam')} disabled={!current || !mayMove(listed)} onClick={() => spam(listed)} />
                </span>
              )}
            </div>
  )
}

/** The header's right side: list navigation, search, new window, palette and compose. */
function headerTools(scope: AppLayoutScope) {
  const { people } = scope
  const { k, settings, desktop } = scope.data
  const { view, search, searchText, setSearchText } = scope.looking
  const { openThread, alone, index, threads, unloaded, step, hasMore } = scope.list
  const { searches, shownSaved, openSaved, saveSearch, splitOff } = scope.saved
  const { searchAsSaid, searchTyped, closeSearch, openSearch } = scope.nav
  const { linkHere, openHereInWindow } = scope.windows
  const { setOverlay } = scope.screen
  const { personThread, personVisible } = people
  const { elsewhere, lone, asking, inFeeds, inContacts, fresh, section } = scope
  // Tasks and People filter their own lists with a search field of their own, in the same place.
  const ownSearch = section === 'tasks' || (section === 'people' && !openThread)
  const placeholder = section === 'calendar' ? t('Search events and mail') : inFeeds ? t('Search feeds') : t('Search mail, as in Gmail: from:, is:unread… or ? and words')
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
              {personThread && <Action icon={<PanelRight size={18} />} label={personVisible ? t('Hide person') : t('Show person')} keys={k('person-panel')} onClick={people.togglePerson} />}
            </div>
          )}
          {lone ? null : ownSearch ? (
            <HeadSlot place="search" />
          ) : searchText !== null ? (
            <SearchField
              text={searchText}
              onText={setSearchText}
              asking={asking}
              placeholder={placeholder}
              searches={searches}
              recent={settings.recentSearches ?? []}
              shown={shownSaved}
              savable={!shownSaved && !inFeeds && !inContacts && Boolean(search || searchText.trim())}
              saveKey={k('save-search')}
              onSubmit={(text = searchText) => {
                // A leading ? asks in plain words; without AI the words are interpreted locally.
                const question = text.trim().match(/^\?\s*(.+)/)?.[1]
                if (question) return void searchAsSaid(question)
                searchTyped(text.trim())
                ;(document.activeElement as HTMLElement)?.blur()
              }}
              onPick={(saved) => (openSaved(saved), (document.activeElement as HTMLElement)?.blur())}
              onSave={saveSearch}
              onSplit={splittable(view) && !inContacts && !shownSaved?.split && (search || searchText.trim()) ? () => splitOff((searchText || search).trim()) : undefined}
              onClose={closeSearch}
            />
          ) : (
            <Action icon={<Search size={18} />} label={t('Search')} keys={k('search')} onClick={openSearch} />
          )}
          {desktop.windows && !focusedWindow && linkHere() && (
            <Action icon={<SquareArrowOutUpRight size={18} />} label={t('Open in a new window')} keys={k('window-open')} className="dispensable" onClick={openHereInWindow} />
          )}
          <Action icon={<CommandIcon size={18} />} label={t('Commands')} keys={k('palette')} className="dispensable" onClick={() => setOverlay({ name: 'palette' })} />
          <HeadMore />
          <button className="compose" title={titled(fresh.label, k(fresh.key))} aria-label={fresh.label} onClick={fresh.run}>
            {fresh.icon}
            <span className="dispensable">{fresh.label}</span>
          </button>
    </>
  )
}

/** Everything under the header: the list, the reader beside or replacing it, and the side panels. */
function besidePane(scope: AppLayoutScope) {
  const { saveSettings, settings } = scope.data
  const { openThread } = scope.list
  const { besideList, pane, messageList } = scope
  const { sizeOf, measured, cramped, squeezed, measureRoom, sash, room, setDragged } = scope.space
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
            {...(pane === 'below' ? sash('listHeight', room.height - READER_BELOW_LIST) : sash('list', room.width - READER_BESIDE_LIST))}
            snap={openThread ? [{ below: pane === 'below' ? LIST_HEIGHT_HIDE : LIST_HIDE, to: 0 }] : undefined}
            onDone={(size) =>
              size === 0
                ? (setDragged({}), saveSettings({ appearance: { ...settings.appearance, readingPane: 'off' } }))
                : sash(pane === 'below' ? 'listHeight' : 'list').onDone(size)
            }
          />
        )}
        {mainPane(scope)}
        </div>
        {sidePanels(scope)}
        </div>
  )
}

/**
 * The main pane: a page for each section, kept as it was left. Mail and Feeds each keep their list under the
 * conversation open in it.
 */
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

/** A list's page: the conversation open in it, else the list, or where the list is beside, what to press to open one. */
function listPage(scope: AppLayoutScope) {
  const { calendar, tasks, people, feedIcons } = scope
  const { settings, saveSettings, desktop, identities, bodies } = scope.data
  const addLanguage = (list: 'untranslated' | 'alwaysTranslated', language: string) => saveSettings({ [list]: [...new Set([...(settings[list] ?? []), language])] })
  const { openThread, openConversation } = scope.list
  const { reply, shownConversation, outgoingOf, editDraft } = scope.composer
  const { isMuted, shownLabels, discardDrafts, unsubscribe, openPage } = scope.triage
  const { look, saveAttachments } = scope.files
  const { dismissWarning, showLabel } = scope.nav
  const { calendarOn } = calendar
  const { tasksOn, taskData } = tasks
  const { isOwn } = people
  const { accounts, besideList, arrived, lone, kb, messageList, startAt, safetyVersion, isFeed, reader, readOnOpen, images, removeInvite, answeredInvite, openMail } = scope
  return openThread && !shownConversation ? (
            <div className="empty" />
          ) : openThread && shownConversation ? (
            <Reader
              key={openThread.id}
              startAt={startAt?.thread === openThread.id ? startAt.message : undefined}
              thread={openThread}
              conversation={shownConversation}
              sending={(m) => outgoingOf(m)?.state}
              account={accounts.find((a) => a.id === openThread.accountId)}
              aliases={identities[openThread.accountId]?.map((i) => i.email)}
              bodies={bodies}
              safetyVersion={safetyVersion}
              images={images}
              dismissed={settings.dismissedWarnings ?? []}
              trustedSenders={settings.trustedSenders ?? []}
              onDismiss={dismissWarning}
              muted={isMuted(openThread)}
              labels={shownLabels(openThread.accountId, labelsOn(openConversation ?? openThread.messages))}
              onLabel={(path) => showLabel(openThread.accountId, path)}
              ai={settings.ai?.ready === true && !isFeed(openThread)}
              translator={translatableOf(settings)}
              untranslated={settings.untranslated}
              onUntranslated={(language) => addLanguage('untranslated', language)}
              alwaysTranslated={settings.alwaysTranslated}
              onAlwaysTranslated={(language) => addLanguage('alwaysTranslated', language)}
              voice={settings.voice}
              control={reader}
              // Bodies are fetched without marking the message read; it is marked read when shown, later or never per Settings → General.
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
              onFindMail={(messageId) => openMail(messageId, openThread.accountId)}
              onShowEvent={calendarOn ? (start, id) => calendar.showEvent(new Date(start), id) : undefined}
              onAddEvents={calendarOn ? (drafts) => calendar.dialogs.actions.makeAll(drafts, openThread.accountId) : undefined}
              onSuggested={
                tasksOn && settings.ai?.ready && !isFeed(openThread)
                  ? {
                      make: async (s) => void (await tasks.actions.make({ title: s.title, due: s.due }, mailOf(openThread))),
                      edit: (s) => tasks.actions.create({ text: s.title, due: s.due, mail: mailOf(openThread) }),
                    }
                  : undefined
              }
              strip={(() => {
                const task = tasks.taskOf(openThread)
                return task && <TaskStrip task={task} lists={taskData?.lists ?? []} actions={tasks.actions} onOpen={() => tasks.showTask(task.id)} />
              })()}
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

/** The person panel and the day panel, each with its resize sash. */
function sidePanels(scope: AppLayoutScope) {
  const { calendar, tasks, people } = scope
  const { desktop } = scope.data
  const { openThread } = scope.list
  const { dayShown, setDayShown } = calendar
  const { personVisible, isOwn, shownPerson } = people
  const { accounts, inContacts, elsewhere } = scope
  const { squeezed, cramped, measured, sash, panelMax, setDragged } = scope.space
  return (
    <>
        {personVisible && shownPerson && (inContacts ? !squeezed : !cramped || !measured) && (
          <Sash
            label="person panel"
            sizes="after"
            {...sash('person', panelMax)}
            snap={inContacts ? undefined : [{ below: PERSON_HIDE, to: 0 }]}
            onDone={(size) => (size === 0 ? (setDragged({}), people.setPersonOver(false), people.savePerson({ hidden: true })) : sash('person').onDone(size))}
          />
        )}
        {inContacts && people.markedPeople.length > 1 ? (
          <PeoplePicked
            people={people.markedPeople}
            onWrite={() => people.writeToPeople(people.markedPeople)}
            onAddToGroup={() => people.addToGroup(people.markedPeople)}
            onNewGroup={() => people.newGroupOf(people.markedPeople)}
            onSearch={() => people.searchWith(people.markedPeople.map((p) => `with:${p.address}`).join(' OR '))}
            onClear={people.clearMarked}
          />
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
            onDone={people.doneWith}
            onEdit={() => people.editPerson(shownPerson.address!.toLowerCase())}
            editor={people.editing && people.personInfo && <EditContact info={people.personInfo} onSave={(fields) => people.saveEdits(people.editing!, fields)} onCancel={people.stopEditing} />}
            after={
              inContacts &&
              people.personInfo && (
                <PersonFoot
                  info={people.personInfo}
                  groups={(people.groups ?? []).filter((g) => g.members.some((m) => m.address === people.personInfo!.address || people.personInfo!.addresses.includes(m.address)))}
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
            {...sash('day', panelMax)}
            snap={[{ below: DAY_HIDE, to: 0 }]}
            onDone={(size) => (size === 0 ? (setDragged({}), setDayShown(null)) : sash('day').onDone(size))}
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

/**
 * Key hints in the footer, from the section's list in sections.ts: the first key of each hint's shortcuts with its
 * label. Hints whose shortcuts have no key are skipped. In People with a conversation open, Mail's hints show.
 */
function hintsFooter(scope: AppLayoutScope) {
  const { k } = scope.data
  const { openThread } = scope.list
  const { section } = scope
  const shown = section === 'people' && openThread ? 'mail' : section
  return (
    <footer className="hints">
      {SECTIONS.find((s) => s.id === shown)!.hints.map(({ label, ids = [], pressed }) => {
        const keys = pressed ? [pressed] : ids.map(k).filter((key) => key !== undefined)
        return keys.length > 0 && (
          <span key={label}>
            {keys.map((key) => <kbd key={key}>{key}</kbd>).flatMap((el, i) => (i ? [' ', el] : [el]))} {t(label)}
          </span>
        )
      })}
    </footer>
  )
}

/** What the layout reads of App's scope, plus the rendered message list and overlays. */
type AppLayoutScope = SidebarScope &
  Pick<
    AppScope,
    | 'composer' | 'files' | 'fileDrop' | 'list' | 'nav' | 'settingsOps' | 'space' | 'sections'
    | 'title' | 'subtitle' | 'lone' | 'arrived' | 'mailOnly' | 'spamLabel' | 'answering'
    | 'picked' | 'listed' | 'marksRead' | 'labelling' | 'elsewhere' | 'asking' | 'inFeeds' | 'inContacts' | 'fresh' | 'besideList'
    | 'pane' | 'feedIcons' | 'kb' | 'startAt' | 'safetyVersion'
    | 'isFeed' | 'reader' | 'readOnOpen' | 'images' | 'removeInvite' | 'answeredInvite' | 'openMail'
  > & { messageList: React.JSX.Element; overlays: React.JSX.Element }
