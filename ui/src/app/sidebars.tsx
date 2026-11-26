import { FEEDS } from '../../../server/mail/listed.ts'
import { CalendarSidebar } from '../calendar/CalendarSidebar'
import { FeedsSidebar } from '../mail/FeedsSidebar'
import { splitsIn, unreadIn } from '../mail/searches'
import { Sidebar } from '../mail/Sidebar'
import { PeopleSidebar } from '../people/PeopleSidebar'
import { TasksSidebar } from '../tasks/TasksSidebar'
import { SearchesSidebar } from '../search/SearchesSidebar'
import { calendarSidebar } from './calendarMenus'
import type { AppScope } from './scope'
import type { SidebarOrder } from '../../../server/api/settings.js'

export type SidebarScope = Pick<
  AppScope,
  | 'folderOps' | 'feedOps' | 'calendar' | 'tasks' | 'people' | 'section' | 'data' | 'screen' | 'looking' | 'triage' | 'saved'
  | 'windows' | 'outboxOps' | 'booking' | 'accounts' | 'side' | 'together' | 'nav'
>

export function sectionSidebar(scope: SidebarScope) {
  const { folderOps, feedOps, calendar, tasks, people, section } = scope
  const { folders, labels, unread, outbox, feedUnread, draftCounts, splitUnread, sharedUnread, desktop, settings } = scope.data
  const { setOverlay, openSettings } = scope.screen
  const { view, show } = scope.looking
  const { takesThreads, dropThreads, labelMenu } = scope.triage
  const { splitsShown, inboxView, searches, moveSearch } = scope.saved
  const { linkOf, newWindow } = scope.windows
  const { waitingCommands, showWaiting } = scope.outboxOps
  const { bookable } = scope.booking
  const { accounts, together } = scope
  const { sidebar, saveSidebar, collapse, favorites, orderFavorites, favoriteItem } = scope.side
  const collapsed = sidebar.collapsed ?? []
  const order = sidebar.order ?? {}
  const onOrder = (name: keyof SidebarOrder, keys: string[]) => saveSidebar({ order: { ...order, [name]: keys } })
  switch (section) {
    case 'calendar': {
      const { menu, showTasks } = calendarSidebar(scope)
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
          menu={menu}
          onBookingLink={bookable ? () => setOverlay({ name: 'booking-link' }) : undefined}
          onManage={() => openSettings('calendars')}
          taskLists={tasks.tasksOn ? tasks.taskData?.lists : undefined}
          tasksHidden={settings.calendarTasksHidden}
          onTasksShown={showTasks}
        />
      )
    }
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
          onNewList={tasks.newTaskList}
          listMenu={tasks.taskListMenu}
          newWindow={desktop.windows ? (mode) => () => newWindow(linkOf({ tasks: mode })) : undefined}
          onManage={() => openSettings('tasks')}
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
        />
      )
    case 'mail':
      if (scope.looking.search)
        return (
          <SearchesSidebar
            saved={searches.filter((s) => !s.split)}
            recent={settings.recentSearches ?? []}
            shown={scope.saved.shownSaved}
            query={scope.looking.search}
            collapsed={collapsed}
            onCollapse={collapse}
            onSaved={scope.saved.openSaved}
            onRecent={(query) => scope.nav.searchFor(query)}
            onManage={() => openSettings('searches')}
            savedMenu={(saved) => [...scope.saved.savedMenu(saved), favoriteItem({ search: saved.id })]}
            recentMenu={scope.saved.recentMenu}
            recentsMenu={scope.saved.recentsMenu}
          />
        )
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
          labels={labels}
          labelMenu={labelMenu}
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
          conversations={{ fits: takesThreads, onDrop: dropThreads }}
          splits={splitsShown === 'sidebar' ? (inbox) => splitsIn(searches, inbox).map((s) => ({ id: s.id, name: s.name, unread: unreadIn(splitUnread, inbox, s.id, unread) })) : undefined}
          inboxUnread={(inbox) => (splitsIn(searches, inbox).length ? unreadIn(splitUnread, inbox, '', unread) : undefined)}
          favorites={{
            list: favorites,
            searches,
            onSaved: scope.saved.openSaved,
            savedMenu: scope.saved.savedMenu,
            favoriteItem,
            onOrder: orderFavorites,
          }}
        />
      )
  }
}
