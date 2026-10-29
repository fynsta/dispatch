import { AppWindow, ArrowLeft, Bell, BellOff, Check, CircleCheck, ChevronDown, ChevronUp, Clock, Command as CommandIcon, FolderInput, Forward, Mail, MailOpen, PanelLeftOpen, PanelRight, Reply, ReplyAll, Search, ShieldAlert, Star, Tag, Trash2 } from 'lucide-react'
import type { CSSProperties } from 'react'
import { t, tn } from '../i18n'
import { CalendarView } from '../calendar/CalendarView'
import { FEEDS, focusedWindow } from '../api'
import { DayPanel } from '../calendar/DayPanel'
import { SearchField } from '../mail/SearchField'
import { splitsIn, splittable, unreadIn } from '../mail/searches'
import { Contacts } from '../people/Contacts'
import { PersonPanel } from '../people/PersonPanel'
import { Reader } from '../mail/Reader'
import { Sidebar } from '../mail/Sidebar'
import { Sash } from '../components/Sash'
import { Keys, titled } from '../keys'
import { mac } from '../platform'
import type { Thread } from '../mail/threads'
import { Action, fitting, PickAll } from '../mail/Toolbar'
import { TaskStrip, TasksView } from '../tasks/TasksView'
import { dueCount } from '../tasks/tasks'
import { labelsOn } from './shared'
import { CALENDAR_WIDTH, DAY_HIDE, LIST_HEIGHT_HIDE, LIST_HIDE, PERSON_HIDE, READER_BELOW_LIST, READER_BESIDE_LIST, SIDEBAR_HIDE, SIDEBAR_RAIL, SIDEBAR_SNAP, TASK_DETAIL_WIDTH } from './sizes'
import { mailOf } from './useTasks'
import type { AppScope } from './scope'
import type * as React from 'react'

/**
 * The window: the sidebar, the list and what is read beside or below it, the calendar, Tasks or People in their place,
 * the panels at the side, the sashes between them, and over it all `overlays`.
 */
export function appLayout(scope: AppLayoutScope) {
  const { keymap } = scope.data
  const { sizeOf, dropping, listWidth, listHeight, overlays } = scope
  return (
    <Keys.Provider value={keymap}>
    <div
      className={['app', mac && navigator.userAgent.includes('Electron') && 'electron', sizeOf('sidebar') === 0 && 'sidebar-hiding'].filter(Boolean).join(' ')}
      {...dropping}
      style={
        {
          '--sidebar-width': `${sizeOf('sidebar')}px`,
          '--list-width': `${listWidth}px`,
          '--list-height': `${listHeight}px`,
          '--person-width': `${sizeOf('person')}px`,
          '--day-width': `${sizeOf('day')}px`,
          '--event-width': `${sizeOf('event')}px`,
          '--tasks-width': `${sizeOf('tasks')}px`,
        } as CSSProperties
      }
    >
      {sidebarPane(scope)}
      <div className="content">
        {headerBar(scope)}
        {besidePane(scope)}
        {hintsFooter(scope)}
      </div>

      {overlays}
    </div>
    </Keys.Provider>
  )
}

/** The sidebar, and the sash that sizes it. */
function sidebarPane(scope: AppLayoutScope) {
  const { folderOps, feedOps, calendar, tasks } = scope
  const { folders, unread, outbox, settings, feedUnread, draftCounts, splitUnread, desktop } = scope.data
  const { setOverlay, openSettings, overlay } = scope.screen
  const { view } = scope.looking
  const { takesThreads, dropThreads, draggedOne } = scope.triage
  const { splitsShown, inboxView, searches } = scope.saved
  const { linkOf, newWindow } = scope.windows
  const { waitingCommands, showWaiting } = scope.outboxOps
  const { calendarOn, calendarOpen } = calendar
  const { tasksOn, tasksOpen, taskData } = tasks
  const { accounts, sidebar, together, saveSidebar, show, collapse, peopleOn, toggleSidebar, rail, sash, setDragged } = scope
  return (
    <>
      {!sidebar.hidden && (
        <>
        <Sidebar
          accounts={accounts}
          folders={folders}
          unread={unread}
          offline={outbox.offline}
          waiting={waitingCommands().flatMap((c) => (c.accountId ? [c.accountId] : []))}
          onOffline={showWaiting}
          feeds={settings.feeds === true}
          feedFolders={folders[FEEDS]}
          feedUnread={feedUnread}
          drafts={draftCounts}
          view={splitsShown === 'sidebar' ? view : inboxView}
          together={together}
          addLine={!together && !sidebar.addDismissed}
          onDismissAdd={() => saveSidebar({ addDismissed: true })}
          collapsed={sidebar.collapsed ?? []}
          folderOrder={sidebar.folders ?? {}}
          onView={show}
          onCollapse={collapse}
          onOrderAccounts={(ids) => saveSidebar({ accounts: ids })}
          onOrderFolders={(id, paths) => saveSidebar({ folders: { ...sidebar.folders, [id]: paths } })}
          onSettings={(id) => openSettings('accounts', { name: 'settings', id })}
          folderMenu={folderOps.folderMenu}
          newWindow={
            desktop.windows
              ? (to) => {
                  const link = linkOf(to)
                  return link ? () => newWindow(link) : undefined
                }
              : undefined
          }
          onAdd={() => openSettings('accounts', { name: 'email' })}
          onSubscribe={() => setOverlay({ name: 'subscribe' })}
          onManageFeeds={() => openSettings('feeds')}
          onMoveFeed={feedOps.moveFeed}
          calendar={calendarOn}
          people={peopleOn}
          calendarOpen={calendarOpen}
          onCalendar={calendar.openCalendar}
          tasks={tasksOn}
          tasksOpen={tasksOpen}
          tasksDue={dueCount(taskData?.tasks ?? [])}
          onTasks={tasks.openTasks}
          onManageCalendars={() => openSettings('calendars')}
          onHide={toggleSidebar}
          settingsOpen={overlay?.name === 'settings'}
          onSettingsWindow={() => openSettings('general')}
          rail={rail}
          conversations={{ fits: takesThreads, onDrop: dropThreads }}
          toTask={{ fits: () => Boolean(tasksOn && draggedOne()), onDrop: () => tasks.taskFrom(draggedOne() ?? undefined) }}
          splits={splitsShown === 'sidebar' ? (inbox) => splitsIn(searches, inbox).map((s) => ({ id: s.id, name: s.name, unread: unreadIn(splitUnread, inbox, s.id, unread) })) : undefined}
          inboxUnread={(inbox) => (splitsIn(searches, inbox).length ? unreadIn(splitUnread, inbox, '', unread) : undefined)}
        />
        <Sash
          label="sidebar"
          sizes="before"
          {...sash('sidebar')}
          snap={[
            { below: SIDEBAR_HIDE, to: 0 },
            { below: SIDEBAR_SNAP, to: SIDEBAR_RAIL },
          ]}
          onDone={(size) => (size === 0 ? (setDragged({}), saveSidebar({ hidden: true })) : sash('sidebar').onDone(size))}
        />
        </>
      )}
    </>
  )
}

/** The header: where this is, what is done to the conversation read or the list, searching, and composing. */
function headerBar(scope: AppLayoutScope) {
  const { k } = scope.data
  const { search } = scope.looking
  const { openThread } = scope.list
  const { calendarOpen } = scope.calendar
  const { tasksOpen } = scope.tasks
  const { sidebar, toggleSidebar, title, subtitle, elsewhere, inContacts } = scope
  return (
        <header ref={fitting} className="top">
          {sidebar.hidden && !focusedWindow && <Action icon={<PanelLeftOpen size={18} />} label={t('Show sidebar')} keys={k('sidebar')} onClick={toggleSidebar} />}
          {/* Where this is: the sidebar and the search field show it, so it shows only without them, but screen readers always hear it. */}
          <h1 className={sidebar.hidden && !search ? 'where' : 'visually-hidden'}>{calendarOpen ? t('Calendar') : tasksOpen ? t('Tasks') : title}</h1>
          {sidebar.hidden && !search && subtitle && !elsewhere && <span className="where-in muted">{subtitle}</span>}
          {elsewhere ? null : openThread ? threadActions(scope, openThread) : inContacts ? null : listActions(scope)}
          {headerTools(scope)}
        </header>
  )
}

/** What is done to the conversation read. */
function threadActions(scope: AppLayoutScope, openThread: Thread) {
  const { tasks } = scope
  const { k } = scope.data
  const { setReading } = scope.list
  const { isDoneless, markDone, mayMove, remove, snoozesHere, snooze, mayMark, star, toggleRead, chooseFolder, isGmail, chooseLabels, isMuted, isShared, toggleMute, spam } = scope.triage
  const { reply } = scope.composer
  const { tasksOn } = tasks
  const { lone, title, mailOnly, spamLabel, answering } = scope
  return (
            <div className="actions">
              {!lone && (
                <>
                  <Action icon={<ArrowLeft size={18} />} label={t('Back to {folder}', { folder: title })} keys={k('back')} onClick={() => setReading(false)} />
                  <span className="divider" />
                </>
              )}
              {/* What's done most comes first; after the divider, what's done now and then. */}
              {mailOnly && <Action icon={<Check size={18} />} label={t('Done')} keys={k('done')} disabled={isDoneless(openThread)} onClick={() => markDone([openThread])} />}
              <Action icon={<Trash2 size={18} />} label={t('Delete')} keys={k('delete')} disabled={!mayMove([openThread])} onClick={() => remove([openThread], t('Deleted'))} />
              {mailOnly && <Action icon={<Clock size={18} />} label={t('Snooze')} keys={k('snooze')} disabled={!mayMove([openThread]) && !snoozesHere([openThread])} onClick={() => snooze([openThread])} />}
              <Action icon={<Star size={18} className={openThread.starred ? 'star' : undefined} />} label={t('Star')} keys={k('star')} disabled={!mayMark([openThread], 'starred')} onClick={() => star([openThread])} />
              {mailOnly && tasksOn && <Action icon={<CircleCheck size={18} />} label={t('Task')} keys={k('task')} onClick={() => tasks.taskFrom(openThread)} />}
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

/** What is done to the conversations listed, picked or under the cursor. */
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

/** The header's other end: moving through the list, searching, a new window, the palette and composing. */
function headerTools(scope: AppLayoutScope) {
  const { people } = scope
  const { k, settings, desktop } = scope.data
  const { view, search, searchText, setSearchText } = scope.looking
  const { openThread, index, threads, unloaded, step, hasMore } = scope.list
  const { searches, shownSaved, openSaved, saveSearch, splitOff } = scope.saved
  const { searchAsSaid, searchTyped, closeSearch, openSearch } = scope.nav
  const { linkHere, openHereInWindow } = scope.windows
  const { setOverlay } = scope.screen
  const { personThread, personVisible } = people
  const { elsewhere, lone, asking, inFeeds, inContacts, fresh } = scope
  return (
    <>
          <span className="spacer" />
          {openThread && !elsewhere && (
            <div className="actions dispensable">
              {!lone && (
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
          {lone ? null : searchText !== null ? (
            <SearchField
              text={searchText}
              onText={setSearchText}
              asking={asking}
              placeholder={t('Search, as in Gmail: from:, is:unread… or ? and words')}
              searches={searches}
              recent={settings.recentSearches ?? []}
              shown={shownSaved}
              savable={!shownSaved && !inFeeds && !inContacts && Boolean(search || searchText.trim())}
              saveKey={k('save-search')}
              onSubmit={(text = searchText) => {
                // Without AI, the words are read on this Mac.
                const said = text.trim().match(/^\?\s*(.+)/)?.[1]
                if (said) return void searchAsSaid(said)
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
          {desktop.windows && !focusedWindow && (elsewhere || inContacts || openThread) && linkHere() && (
            <Action icon={<AppWindow size={18} />} label={t('Open in a new window')} keys={k('window-open')} className="dispensable" onClick={openHereInWindow} />
          )}
          <Action icon={<CommandIcon size={18} />} label={t('Commands')} keys={k('palette')} className="dispensable" onClick={() => setOverlay({ name: 'palette' })} />
          <button className="compose" title={titled(fresh.label, k(fresh.key))} aria-label={fresh.label} onClick={fresh.run}>
            {fresh.icon}
            <span className="dispensable">{fresh.label}</span>
          </button>
    </>
  )
}

/** What fills the room under the header: the list, what is read beside or in place of it, and the panels at the side. */
function besidePane(scope: AppLayoutScope) {
  const { saveSettings, settings } = scope.data
  const { openThread } = scope.list
  const { sizeOf, besideList, pane, measured, cramped, squeezed, measureRoom, messageList, sash, room, setDragged } = scope
  return (
        <div ref={measureRoom} className={['beside', besideList && `split ${pane}`, besideList && openThread && 'reading', measured && cramped && 'cramped', measured && squeezed && 'squeezed', sizeOf('person') === 0 && 'person-hiding', sizeOf('day') === 0 && 'day-hiding', (sizeOf('list') === 0 || sizeOf('listHeight') === 0) && 'list-hiding'].filter(Boolean).join(' ')}>
        <div className="panes">
        {besideList && <main className="listed">{messageList}</main>}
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

/** What is read, or the calendar, Tasks or People in its place, or else the list. */
function mainPane(scope: AppLayoutScope) {
  const { calendar, tasks, people } = scope
  const { settings, desktop, identities, bodies } = scope.data
  const { setOverlay, openSettings } = scope.screen
  const { openThread, openConversation } = scope.list
  const { reply, shownConversation, outgoingOf, editDraft } = scope.composer
  const { isMuted, shownLabels, discardDrafts, unsubscribe, openPage } = scope.triage
  const { quickLook, saveAttachments } = scope.files
  const { dismissWarning, showLabel } = scope.nav
  const { calendarOn, calendarOpen, calendarView } = calendar
  const { tasksOn, tasksOpen, taskData, tasksView } = tasks
  const { isMe } = people
  const { bookable } = scope.booking
  const { accounts, inContacts, besideList, arrived, lone, kb, sash, measured, room, messageList, startAt, safetyVersion, isFeed, reader, readOnOpen, trust, removeInvite, openMail } = scope
  return (
        <main>
          {calendarOpen ? (
            <CalendarView ref={calendarView} calendars={calendar.calendars} accounts={accounts} version={calendar.calendarVersion} renamed={calendar.renamed} actions={calendar.dialogs.actions}
              pending={calendar.dialogs.pending}
              onSettled={calendar.dialogs.settle}
              onManage={() => openSettings('calendars')}
              onBookingLink={bookable ? () => setOverlay({ name: 'booking-link' }) : undefined}
              tasks={tasks.calendarTasks}
              eventSash={sash('event', measured ? room.width - CALENDAR_WIDTH : undefined)}
            />
          ) : tasksOpen ? (
            <TasksView ref={tasksView} data={taskData} renamed={tasks.renamed} accounts={accounts} actions={tasks.actions} onOpenMail={tasks.openTaskMail} onPickList={tasks.chooseTaskList} onMoveTo={tasks.moveTasks} onRenameList={tasks.renameTaskListTo} onManage={() => openSettings('tasks')} onNewList={tasks.newTaskList} listMenu={tasks.taskListMenu} sash={sash('tasks', measured ? room.width - TASK_DETAIL_WIDTH : undefined)} />
          ) : openThread ? (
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
              imagesFrom={settings.imagesFrom ?? []}
              dismissed={settings.dismissedWarnings ?? []}
              trustedSenders={settings.trustedSenders ?? []}
              onDismiss={dismissWarning}
              muted={isMuted(openThread)}
              labels={shownLabels(openThread.accountId, labelsOn(openConversation ?? openThread.messages))}
              onLabel={(path) => showLabel(openThread.accountId, path)}
              ai={settings.ai?.ready === true && !isFeed(openThread)}
              translate={settings.ai?.ready === true}
              voice={settings.voice}
              control={reader}
              // Fetched without being marked read, a message is marked read as it shows, later or not at all as Settings → General say.
              onLoaded={(summary, message) => {
                people.copied(summary, message.cc)
                calendar.inviteRead(openThread.id, message.invite)
                if (!summary.seen) readOnOpen(summary)
              }}
              onTrust={trust}
              onReply={(kind, to) => reply(kind, false, to)}
              onDraft={(m, now) => editDraft(m, now, false, openThread)}
              onDiscard={(m) => discardDrafts([m])}
              onQuickLook={desktop.quickLook ? quickLook : undefined}
              onSaveAll={saveAttachments}
              onFocused={people.focus}
              onPerson={people.clicked}
              onPersonMenu={isFeed(openThread) ? undefined : (p, at) => !isMe(p) && people.openPersonMenu(p, at)}
              onShowInvite={calendarOn ? calendar.showInvite : undefined}
              onInvite={(invite) => calendar.inviteRead(openThread.id, invite)}
              onRemoveInvite={calendarOn ? removeInvite : undefined}
              calendarVersion={calendar.calendarVersion}
              onUnsubscribe={() => unsubscribe([openThread])}
              onOpenLink={openPage}
              onOpenAs={desktop.open && mac ? openPage : undefined}
              opensBehind={settings.feedsBehind === true}
              onFindMail={(messageId) => openMail(messageId, openThread.accountId)}
              onShowEvent={calendarOn ? (start, id) => calendar.showEvent(new Date(start), id) : undefined}
              onAddEvent={calendarOn ? (draft) => calendar.dialogs.actions.create(draft) : undefined}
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
          ) : inContacts ? (
            <Contacts
              contacts={people.contacts}
              filter={people.contactFilter}
              shown={people.contactsShown}
              onShow={people.showContacts}
              onManage={() => openSettings('address-books')}
              index={people.contactAt}
              field={people.contactField}
              onFilter={people.filterContacts}
              onSelect={people.pickContact}
              onOpen={(c) => people.searchWith(`with:${c.address}`)}
              onWriteGroup={people.writeToGroup}
              onMenu={(c, at) => people.openPersonMenu({ name: c.name, address: c.address, inGroup: c.inGroup }, at)}
            />
          ) : besideList ? (
            <div className="empty">
              <span>{kb('open')} {t('Open the selected conversation here')}</span>
            </div>
          ) : arrived && !lone ? (
            messageList
          ) : (
            <div className="empty" />
          )}
        </main>
  )
}

/** The person panel and the day panel, each with the sash that sizes it. */
function sidePanels(scope: AppLayoutScope) {
  const { calendar, tasks, people } = scope
  const { desktop } = scope.data
  const { openThread } = scope.list
  const { dayShown, setDayShown } = calendar
  const { personVisible, isMe, shownPerson } = people
  const { accounts, inContacts, elsewhere, squeezed, cramped, measured, sash, panelMax, setDragged } = scope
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
        {personVisible && shownPerson && (
          <PersonPanel
            person={shownPerson}
            people={people.peopleHere}
            info={people.personInfo}
            rows={people.personRows}
            accounts={accounts}
            isOwn={isMe}
            selected={people.personRow}
            over={people.personOver}
            always={inContacts}
            onPerson={(p) => people.pick(p.address!)}
            onWrite={() => people.writeToPerson()}
            onSearch={people.searchWith}
            onAllowed={people.askAgain}
            onMenu={(at) => people.openPersonMenu(shownPerson, at)}
            onOpen={people.openPersonRow}
            onCopy={people.copyAddress}
            onQuickLook={desktop.quickLook ? people.quickLookPersonFile : undefined}
          />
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
            actions={calendar.dialogs.actions}
            pending={calendar.dialogs.pending}
            onSettled={calendar.dialogs.settle}
            onDay={setDayShown}
            onClose={() => setDayShown(null)}
            tasks={tasks.calendarTasks}
          />
        )}
    </>
  )
}

/** The hints at the window's foot. */
function hintsFooter(scope: AppLayoutScope) {
  const { calendarOpen } = scope.calendar
  const { tasksOpen } = scope.tasks
  const { openThread } = scope.list
  const { inContacts, mailOnly, hint } = scope
  return (
    <>
        {calendarOpen ? (
          <footer className="hints">
            {hint(t('Commands'), 'palette')}
            {hint(t('Back, ahead'), 'calendar-back', 'calendar-ahead')}
            {hint(t('Today'), 'calendar-today')}
            {hint(t('Events'), 'calendar-next', 'calendar-previous')}
            {hint(t('Day, week, month, agenda'), 'calendar-day', 'calendar-week', 'calendar-month', 'calendar-agenda')}
            {hint(t('New event'), 'calendar-new')}
            {hint(t('Shortcuts'), 'shortcuts')}
          </footer>
        ) : tasksOpen ? (
          <footer className="hints">
            {hint(t('Done'), 'task-done')}
            {hint(t('Another day'), 'task-due')}
            {hint(t('Star'), 'task-important')}
            {hint(t('Select'), 'task-select')}
            {hint(t('Another list'), 'task-list')}
            {hint(t('Delete'), 'task-delete')}
            {hint(t('Actions'), 'task-menu')}
            <span>
              <kbd>↵</kbd> {t('Edit')}
            </span>
            <span>
              <kbd>Tab</kbd> {t('Make a step')}
            </span>
            {hint(t('Its conversation'), 'task-mail')}
            {hint(t('New task'), 'task-new')}
            {hint(t('Today, upcoming, anytime, lists'), 'tasks-today', 'tasks-upcoming', 'tasks-anytime', 'tasks-lists')}
          </footer>
        ) : inContacts && !openThread ? (
          <footer className="hints">
            {hint(t('Commands'), 'palette')}
            <span><kbd>C</kbd> {t('New contact')}</span>
            <span><kbd>↵</kbd> {t('All mail')}</span>
            <span><kbd>.</kbd> {t('Actions')}</span>
            <span><kbd>/</kbd> {t('Find')}</span>
            {hint(t('Shortcuts'), 'shortcuts')}
          </footer>
        ) : (
          <footer className="hints">
            {hint(t('Commands'), 'palette')}
            {hint(t('Compose'), 'compose')}
            {hint(t('Done'), 'done')}
            {mailOnly && hint(t('Snooze'), 'snooze')}
            {hint(t('Select'), 'select')}
            {hint(t('Undo'), 'undo')}
            {hint(t('Search'), 'search')}
            {hint(t('Shortcuts'), 'shortcuts')}
          </footer>
        )}
    </>
  )
}

/** What the layout takes: App's scope, the list it made and the overlays over the window. */
export type AppLayoutScope = AppScope & { messageList: React.JSX.Element; overlays: React.JSX.Element }
