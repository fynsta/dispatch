import { AppWindow, ArrowLeft, Bell, BellOff, Check, CircleCheck, ChevronDown, ChevronUp, Clock, Command as CommandIcon, FolderInput, Forward, Mail, MailOpen, PanelLeftOpen, PanelRight, Reply, ReplyAll, Search, ShieldAlert, Star, Tag, Trash2 } from 'lucide-react'
import type { CSSProperties, DragEvent } from 'react'
import { t, tn } from '../i18n'
import { CalendarView } from '../calendar/CalendarView'
import { FEEDS, type Account, type Folder, type Identity, type Invite, type Outbox, type Settings, type Sizes, type Summary, focusedWindow } from '../api'
import { DayPanel } from '../calendar/DayPanel'
import { SearchField } from '../mail/SearchField'
import { splitsIn, splittable, unreadIn } from '../mail/searches'
import { Contacts } from '../people/Contacts'
import { PersonPanel } from '../people/PersonPanel'
import { Reader, type ReaderControl } from '../mail/Reader'
import type { Section } from '../settings/Settings'
import { Sidebar, type View } from '../mail/Sidebar'
import { Sash } from '../components/Sash'
import { Keys, titled } from '../keys'
import { mac } from '../platform'
import type { Thread } from '../mail/threads'
import { Action, fitting, PickAll } from '../mail/Toolbar'
import { TaskStrip, TasksView } from '../tasks/TasksView'
import { dueCount } from '../tasks/tasks'
import { feedActions } from './feeds'
import { folderActions } from './folders'
import { outboxActions } from './outbox'
import { labelsOn, type Desktop, type Overlay } from './shared'
import { CALENDAR_WIDTH, DAY_HIDE, LIST_HEIGHT_HIDE, LIST_HIDE, PERSON_HIDE, READER_BELOW_LIST, READER_BESIDE_LIST, SIDEBAR_HIDE, SIDEBAR_RAIL, SIDEBAR_SNAP, TASK_DETAIL_WIDTH } from './sizes'
import { useBooking } from './useBooking'
import { useCalendar } from './useCalendar'
import { useCompose } from './useCompose'
import { useMailFiles } from './useMailFiles'
import { useMailList } from './useMailList'
import { usePeople } from './usePeople'
import { useSearches } from './useSearches'
import { mailOf, useTasks } from './useTasks'
import { useTriage } from './useTriage'
import { windowLinks } from './windows'
import type * as React from 'react'
import type { Keymap } from '../keys'
import type { Bodies } from '../mail/bodies'
import type { Answering } from './useCompose'

/**
 * The window: the sidebar, the list and what is read beside or below it, the calendar, Tasks or People in their place,
 * the panels at the side, the sashes between them, and over it all `overlays`.
 */
export function appLayout(scope: AppLayoutScope) {
  const {
    keymap, sizeOf, dropping, listWidth, listHeight, sidebar, accounts, folders, unread, outbox, waitingCommands,
    showWaiting, settings, feedUnread, draftCounts, splitsShown, view, inboxView, together, saveSidebar, show,
    collapse, openSettings, folderOps, desktop, linkOf, newWindow, setOverlay, feedOps, calendarOn, peopleOn,
    calendarOpen, calendar, tasksOn, tasksOpen, taskData, tasks, toggleSidebar, overlay, rail, takesThreads,
    dropThreads, searches, splitUnread, sash, setDragged, k, search, title, subtitle, elsewhere, openThread, lone,
    setReading, mailOnly, isDoneless, markDone, mayMove, remove, snoozesHere, snooze, mayMark, star, toggleRead,
    chooseFolder, isGmail, chooseLabels, isMuted, isShared, toggleMute, spamLabel, spam, reply, answering,
    inContacts, picked, all, threads, pickAll, setChecked, gathering, current, viewRole, listed, marksRead,
    labelling, index, unloaded, step, hasMore, personThread, personVisible, people, searchText, setSearchText,
    asking, shownSaved, inFeeds, searchAsSaid, searchTyped, openSaved, saveSearch, splitOff, closeSearch,
    openSearch, linkHere, openHereInWindow, fresh, measureRoom, besideList, pane, measured, cramped, squeezed,
    messageList, room, saveSettings, calendarView, bookable, tasksView, startAt, shownConversation, outgoingOf,
    identities, bodies, safetyVersion, dismissWarning, shownLabels, openConversation, showLabel, isFeed, reader,
    readOnOpen, trust, editDraft, discardDrafts, quickLook, saveAttachments, isMe, removeInvite, unsubscribe,
    openPage, openMail, kb, arrived, shownPerson, panelMax, dayShown, setDayShown, hint, overlays
  } = scope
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
      <div className="content">
        <header ref={fitting} className="top">
          {sidebar.hidden && !focusedWindow && <Action icon={<PanelLeftOpen size={18} />} label={t('Show sidebar')} keys={k('sidebar')} onClick={toggleSidebar} />}
          {/* Where this is: the sidebar and the search field show it, so it shows only without them, but screen readers always hear it. */}
          <h1 className={sidebar.hidden && !search ? 'where' : 'visually-hidden'}>{calendarOpen ? t('Calendar') : tasksOpen ? t('Tasks') : title}</h1>
          {sidebar.hidden && !search && subtitle && !elsewhere && <span className="where-in muted">{subtitle}</span>}
          {elsewhere ? null : openThread ? (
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
          ) : inContacts ? null : (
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
          )}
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
        </header>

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
            <TasksView ref={tasksView} data={taskData} renamed={tasks.renamed} accounts={accounts} actions={tasks.actions} onOpenMail={tasks.openTaskMail} onPickList={tasks.chooseTaskList} onManage={() => openSettings('tasks')} onNewList={tasks.newTaskList} listMenu={tasks.taskListMenu} sash={sash('tasks', measured ? room.width - TASK_DETAIL_WIDTH : undefined)} />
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
        </div>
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
        </div>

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
      </div>

      {overlays}
    </div>
    </Keys.Provider>
  )
}

export type AppLayoutScope = {
  keymap: Keymap
  sizeOf: (name: keyof Sizes) => number
  dropping: { onDragOver: (e: DragEvent) => void; onDragLeave: (e: DragEvent) => void | false; onDrop: (e: DragEvent) => void; }
  listWidth: number
  listHeight: number
  sidebar: { hidden?: boolean; collapsed?: string[]; accounts?: string[]; folders?: Record<string, string[]>; addDismissed?: boolean; }
  accounts: Account[]
  folders: Record<string, Folder[]>
  unread: Record<string, number>
  outbox: Outbox
  waitingCommands: ReturnType<typeof outboxActions>['waitingCommands']
  showWaiting: ReturnType<typeof outboxActions>['showWaiting']
  settings: Settings
  feedUnread: Record<string, number>
  draftCounts: Record<string, number>
  splitsShown: ReturnType<typeof useSearches>['splitsShown']
  view: View
  inboxView: ReturnType<typeof useSearches>['inboxView']
  together: boolean
  saveSidebar: (changes: NonNullable<Settings['sidebar']>) => void
  show: (next: View) => void
  collapse: (id: string) => void
  openSettings: (section: Section, start?: Extract<Overlay, { name: 'settings'; }>['start']) => void
  folderOps: ReturnType<typeof folderActions>
  desktop: Desktop
  linkOf: ReturnType<typeof windowLinks>['linkOf']
  newWindow: ReturnType<typeof windowLinks>['newWindow']
  setOverlay: React.Dispatch<React.SetStateAction<Overlay>>
  feedOps: ReturnType<typeof feedActions>
  calendarOn: ReturnType<typeof useCalendar>['calendarOn']
  peopleOn: boolean
  calendarOpen: ReturnType<typeof useCalendar>['calendarOpen']
  calendar: ReturnType<typeof useCalendar>
  tasksOn: ReturnType<typeof useTasks>['tasksOn']
  tasksOpen: ReturnType<typeof useTasks>['tasksOpen']
  taskData: ReturnType<typeof useTasks>['taskData']
  tasks: ReturnType<typeof useTasks>
  toggleSidebar: () => void | true
  overlay: Overlay
  rail: boolean
  takesThreads: ReturnType<typeof useTriage>['takesThreads']
  dropThreads: ReturnType<typeof useTriage>['dropThreads']
  searches: ReturnType<typeof useSearches>['searches']
  splitUnread: Record<string, Record<string, number>>
  sash: (name: keyof Sizes, max?: number) => { min: number; max: number; onSize: (size: number | null) => void; onDone: (size: number | null) => void; }
  setDragged: React.Dispatch<React.SetStateAction<Sizes>>
  k: (id: string) => string
  search: string
  title: string
  subtitle: string
  elsewhere: boolean
  openThread: ReturnType<typeof useMailList>['openThread']
  lone: boolean
  setReading: ReturnType<typeof useMailList>['setReading']
  mailOnly: boolean
  isDoneless: ReturnType<typeof useTriage>['isDoneless']
  markDone: ReturnType<typeof useTriage>['markDone']
  mayMove: ReturnType<typeof useTriage>['mayMove']
  remove: ReturnType<typeof useTriage>['remove']
  snoozesHere: ReturnType<typeof useTriage>['snoozesHere']
  snooze: ReturnType<typeof useTriage>['snooze']
  mayMark: ReturnType<typeof useTriage>['mayMark']
  star: ReturnType<typeof useTriage>['star']
  toggleRead: ReturnType<typeof useTriage>['toggleRead']
  chooseFolder: ReturnType<typeof useTriage>['chooseFolder']
  isGmail: ReturnType<typeof useTriage>['isGmail']
  chooseLabels: ReturnType<typeof useTriage>['chooseLabels']
  isMuted: ReturnType<typeof useTriage>['isMuted']
  isShared: ReturnType<typeof useTriage>['isShared']
  toggleMute: ReturnType<typeof useTriage>['toggleMute']
  spamLabel: string
  spam: ReturnType<typeof useTriage>['spam']
  reply: ReturnType<typeof useCompose>['reply']
  answering: () => Answering | undefined
  inContacts: boolean
  picked: number
  all: ReturnType<typeof useMailList>['all']
  threads: ReturnType<typeof useMailList>['threads']
  pickAll: ReturnType<typeof useMailList>['pickAll']
  setChecked: ReturnType<typeof useMailList>['setChecked']
  gathering: ReturnType<typeof useMailList>['gathering']
  current: ReturnType<typeof useMailList>['current']
  viewRole: string | null
  listed: Thread[]
  marksRead: boolean
  labelling: boolean
  index: ReturnType<typeof useMailList>['index']
  unloaded: ReturnType<typeof useMailList>['unloaded']
  step: ReturnType<typeof useMailList>['step']
  hasMore: ReturnType<typeof useMailList>['hasMore']
  personThread: ReturnType<typeof usePeople>['personThread']
  personVisible: ReturnType<typeof usePeople>['personVisible']
  people: ReturnType<typeof usePeople>
  searchText: string | null
  setSearchText: React.Dispatch<React.SetStateAction<string | null>>
  asking: boolean
  shownSaved: ReturnType<typeof useSearches>['shownSaved']
  inFeeds: boolean
  searchAsSaid: (text: string) => Promise<void>
  searchTyped: (query: string) => void
  openSaved: ReturnType<typeof useSearches>['openSaved']
  saveSearch: ReturnType<typeof useSearches>['saveSearch']
  splitOff: ReturnType<typeof useSearches>['splitOff']
  closeSearch: () => void
  openSearch: () => void
  linkHere: ReturnType<typeof windowLinks>['linkHere']
  openHereInWindow: ReturnType<typeof windowLinks>['openHereInWindow']
  fresh: { label: string; key: string; icon: React.JSX.Element; run: () => void; }
  measureRoom: (el: HTMLDivElement | null) => void
  besideList: boolean
  pane: "below" | "off" | "right"
  measured: boolean
  cramped: boolean
  squeezed: boolean
  messageList: React.JSX.Element
  room: { width: number; height: number; }
  saveSettings: (changes: Partial<Settings>) => void
  calendarView: ReturnType<typeof useCalendar>['calendarView']
  bookable: ReturnType<typeof useBooking>['bookable']
  tasksView: ReturnType<typeof useTasks>['tasksView']
  startAt: { thread: string; message: string; } | undefined
  shownConversation: ReturnType<typeof useCompose>['shownConversation']
  outgoingOf: ReturnType<typeof useCompose>['outgoingOf']
  identities: Record<string, Identity[]>
  bodies: Bodies
  safetyVersion: number
  dismissWarning: (how: { messageId: string; } | { sender: string; }) => void
  shownLabels: ReturnType<typeof useTriage>['shownLabels']
  openConversation: ReturnType<typeof useMailList>['openConversation']
  showLabel: (accountId: string, path: string) => void
  isFeed: (t: Thread) => boolean
  reader: React.RefObject<ReaderControl | null>
  readOnOpen: (summary: Summary) => void
  trust: (address: string) => void
  editDraft: ReturnType<typeof useCompose>['editDraft']
  discardDrafts: ReturnType<typeof useTriage>['discardDrafts']
  quickLook: ReturnType<typeof useMailFiles>['quickLook']
  saveAttachments: ReturnType<typeof useMailFiles>['saveAttachments']
  isMe: ReturnType<typeof usePeople>['isMe']
  removeInvite: (invite: Invite) => void
  unsubscribe: ReturnType<typeof useTriage>['unsubscribe']
  openPage: ReturnType<typeof useTriage>['openPage']
  openMail: (messageId: string, accountId?: string, split?: string) => void
  kb: (id: string) => "" | React.JSX.Element
  arrived: boolean
  shownPerson: ReturnType<typeof usePeople>['shownPerson']
  panelMax: number | undefined
  dayShown: ReturnType<typeof useCalendar>['dayShown']
  setDayShown: ReturnType<typeof useCalendar>['setDayShown']
  hint: (label: string, ...ids: string[]) => false | React.JSX.Element
  overlays: React.JSX.Element
}
