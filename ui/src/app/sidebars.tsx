import { FEEDS } from '../api'
import { CalendarSidebar } from '../calendar/CalendarSidebar'
import { FeedsSidebar } from '../mail/FeedsSidebar'
import { splitsIn, unreadIn } from '../mail/searches'
import { Sidebar } from '../mail/Sidebar'
import { PeopleSidebar } from '../people/PeopleSidebar'
import { TasksSidebar } from '../tasks/TasksSidebar'
import type { AppScope } from './scope'
import type { SidebarOrder } from '../../../server/api/settings.js'

export type SidebarScope = Pick<
  AppScope,
  | 'folderOps' | 'feedOps' | 'calendar' | 'tasks' | 'people' | 'section' | 'data' | 'screen' | 'looking' | 'triage' | 'saved'
  | 'windows' | 'outboxOps' | 'booking' | 'accounts' | 'sidebar' | 'together' | 'saveSidebar' | 'show' | 'collapse' | 'toggleSidebar'
>

/** Sidebar of the shown section: mail accounts and folders, calendars, task lists, people, or feeds. */
export function sectionSidebar(scope: SidebarScope) {
  const { folderOps, feedOps, calendar, tasks, people, section } = scope
  const { folders, unread, outbox, feedUnread, draftCounts, splitUnread, sharedUnread, desktop, settings, saveSettings } = scope.data
  const { setOverlay, openSettings } = scope.screen
  const { view } = scope.looking
  const { takesThreads, dropThreads } = scope.triage
  const { splitsShown, inboxView, searches, moveSearch } = scope.saved
  const { linkOf, newWindow } = scope.windows
  const { waitingCommands, showWaiting } = scope.outboxOps
  const { bookable } = scope.booking
  const { accounts, sidebar, together, saveSidebar, show, collapse, toggleSidebar } = scope
  const collapsed = sidebar.collapsed ?? []
  const order = sidebar.order ?? {}
  const onOrder = (name: keyof SidebarOrder, keys: string[]) => saveSidebar({ order: { ...order, [name]: keys } })
  switch (section) {
    case 'calendar':
      return (
        <CalendarSidebar
          calendars={calendar.calendars}
          accounts={accounts}
          accountOrder={order.calendarAccounts}
          onOrder={onOrder}
          collapsed={collapsed}
          onCollapse={collapse}
          day={calendar.viewDay}
          onDay={(day) => calendar.calendarView.current?.show(day)}
          onShown={calendar.showCalendar}
          calendarMenu={calendar.calendarMenu}
          onBookingLink={bookable ? () => setOverlay({ name: 'booking-link' }) : undefined}
          onManage={() => openSettings('calendars')}
          onHide={toggleSidebar}
          taskLists={tasks.tasksOn ? tasks.taskData?.lists : undefined}
          tasksHidden={settings.calendarTasksHidden}
          onTasksShown={(list, shown) => {
            const hidden = (settings.calendarTasksHidden ?? []).filter((id) => id !== list.id)
            saveSettings({ calendarTasksHidden: shown ? hidden : [...hidden, list.id] })
          }}
        />
      )
    case 'tasks':
      return (
        <TasksSidebar
          data={tasks.taskData}
          accounts={accounts}
          mode={tasks.taskMode}
          focus={tasks.taskFocus}
          dragged={tasks.draggedTasks}
          groupOrder={order.taskGroups}
          onOrder={onOrder}
          collapsed={collapsed}
          onCollapse={collapse}
          onMode={tasks.showMode}
          onList={tasks.showList}
          onMoveTo={tasks.moveTasks}
          onRename={tasks.renameTaskListTo}
          onNewList={tasks.newTaskList}
          listMenu={tasks.taskListMenu}
          onManage={() => openSettings('tasks')}
          onHide={toggleSidebar}
        />
      )
    case 'people':
      return (
        <PeopleSidebar
          shown={people.contactsShown}
          counts={{
            all: people.everyone?.length,
            unanswered: people.everyone?.filter((c) => c.unanswered).length,
            saved: people.everyone?.filter((c) => c.saved).length,
            birthdays: people.everyone?.filter((c) => c.birthday).length,
          }}
          groups={people.groups ?? []}
          onOrder={(ids) => onOrder('peopleGroups', ids)}
          groupShown={people.shownGroup?.id ?? null}
          collapsed={collapsed}
          onCollapse={collapse}
          onShow={people.showContacts}
          onGroupMenu={people.openGroupMenu}
          onNewGroup={people.newGroup}
          onManage={() => openSettings('address-books')}
          onHide={toggleSidebar}
        />
      )
    case 'feeds':
      return (
        <FeedsSidebar
          folders={folders[FEEDS]}
          unread={feedUnread}
          view={view}
          collapsed={collapsed}
          onCollapse={collapse}
          onView={show}
          onSubscribe={() => setOverlay({ name: 'subscribe' })}
          onManage={() => openSettings('feeds')}
          onMoveFeed={feedOps.moveFeed}
          order={order.feeds}
          onOrder={(paths) => onOrder('feeds', paths)}
          feedMenu={feedOps.feedMenu}
          onHide={toggleSidebar}
        />
      )
    case 'mail':
      return (
        <Sidebar
          accounts={accounts}
          folders={folders}
          unread={unread}
          offline={outbox.offline}
          waiting={waitingCommands().flatMap((c) => (c.accountId ? [c.accountId] : []))}
          onOffline={showWaiting}
          drafts={draftCounts}
          sharedUnread={sharedUnread}
          view={splitsShown === 'sidebar' ? view : inboxView}
          together={together}
          collapsed={collapsed}
          folderOrder={sidebar.folders ?? {}}
          onView={show}
          onCollapse={collapse}
          onOrderAccounts={(ids) => saveSidebar({ accounts: ids })}
          onOrderFolders={(id, paths) => saveSidebar({ folders: { ...sidebar.folders, [id]: paths } })}
          onMoveSplit={moveSearch}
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
          onManage={() => openSettings('accounts')}
          onHide={toggleSidebar}
          conversations={{ fits: takesThreads, onDrop: dropThreads }}
          splits={splitsShown === 'sidebar' ? (inbox) => splitsIn(searches, inbox).map((s) => ({ id: s.id, name: s.name, unread: unreadIn(splitUnread, inbox, s.id, unread) })) : undefined}
          inboxUnread={(inbox) => (splitsIn(searches, inbox).length ? unreadIn(splitUnread, inbox, '', unread) : undefined)}
        />
      )
  }
}
