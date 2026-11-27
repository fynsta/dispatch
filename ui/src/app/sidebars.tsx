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
  switch (scope.section) {
    case 'calendar':
      return calendarSide(scope)
    case 'tasks':
      return tasksSide(scope)
    case 'people':
      return peopleSide(scope)
    case 'feeds':
      return feedsSide(scope)
    case 'mail':
      return scope.looking.search ? searchesSide(scope, scope.looking.search) : mailSide(scope)
  }
}

function arranged({ side }: SidebarScope) {
  const order = side.sidebar.order ?? {}
  return {
    collapsed: side.sidebar.collapsed ?? [],
    onCollapse: side.collapse,
    order,
    onOrder: (name: keyof SidebarOrder, keys: string[]) => side.saveSidebar({ order: { ...order, [name]: keys } }),
  }
}

function calendarSide(scope: SidebarScope) {
  const { calendar, tasks, accounts } = scope
  const { setOverlay, openSettings } = scope.screen
  const { collapsed, onCollapse, order, onOrder } = arranged(scope)
  const { menu, showTasks } = calendarSidebar(scope)
  return (
    <CalendarSidebar
      calendars={calendar.calendars}
      accounts={accounts}
      accountOrder={order.calendarAccounts}
      onOrder={onOrder}
      collapsed={collapsed}
      onCollapse={onCollapse}
      shown={calendar.viewed}
      onDay={(day) => calendar.calendarView.current?.show(day)}
      onShown={calendar.showCalendar}
      menu={menu}
      onBookingLink={scope.booking.bookable ? () => setOverlay({ name: 'booking-link' }) : undefined}
      onManage={() => openSettings('calendars')}
      taskLists={tasks.tasksOn ? tasks.taskData?.lists : undefined}
      tasksHidden={scope.data.settings.calendarTasksHidden}
      onTasksShown={showTasks}
    />
  )
}

function tasksSide(scope: SidebarScope) {
  const { tasks, accounts } = scope
  const { inWindow } = scope.windows
  const { collapsed, onCollapse, order, onOrder } = arranged(scope)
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
      onCollapse={onCollapse}
      onMode={tasks.showMode}
      onList={tasks.showList}
      onMoveTo={tasks.moveTasks}
      onNewList={tasks.newTaskList}
      listMenu={tasks.taskListMenu}
      inWindow={(mode) => inWindow({ tasks: mode })}
      onManage={() => scope.screen.openSettings('tasks')}
    />
  )
}

function peopleSide(scope: SidebarScope) {
  const { people } = scope
  const { collapsed, onCollapse, onOrder } = arranged(scope)
  const counted = (key: 'unanswered' | 'saved' | 'birthday') => people.everyone?.filter((c) => c[key]).length
  return (
    <PeopleSidebar
      shown={people.contactsShown}
      counts={{ all: people.everyone?.length, unanswered: counted('unanswered'), saved: counted('saved'), birthdays: counted('birthday') }}
      groups={people.groups ?? []}
      onOrder={(ids) => onOrder('peopleGroups', ids)}
      groupShown={people.shownGroup?.id ?? null}
      collapsed={collapsed}
      onCollapse={onCollapse}
      onShow={people.showContacts}
      onGroupMenu={people.openGroupMenu}
      onNewGroup={people.newGroup}
      onManage={() => scope.screen.openSettings('address-books')}
    />
  )
}

function feedsSide(scope: SidebarScope) {
  const { feedOps } = scope
  const { folders, feedUnread } = scope.data
  const { setOverlay, openSettings } = scope.screen
  const { collapsed, onCollapse, order, onOrder } = arranged(scope)
  return (
    <FeedsSidebar
      folders={folders[FEEDS]}
      unread={feedUnread}
      view={scope.looking.view}
      collapsed={collapsed}
      onCollapse={onCollapse}
      onView={scope.looking.show}
      onSubscribe={() => setOverlay({ name: 'subscribe' })}
      onManage={() => openSettings('feeds')}
      onMoveFeed={feedOps.moveFeed}
      order={order.feeds}
      onOrder={(paths) => onOrder('feeds', paths)}
      feedMenu={feedOps.feedMenu}
    />
  )
}

function searchesSide(scope: SidebarScope, query: string) {
  const { saved } = scope
  const { collapsed, onCollapse } = arranged(scope)
  return (
    <SearchesSidebar
      saved={saved.searches.filter((s) => !s.split)}
      recent={scope.data.settings.recentSearches ?? []}
      shown={saved.shownSaved}
      query={query}
      collapsed={collapsed}
      onCollapse={onCollapse}
      onSaved={saved.openSaved}
      onRecent={(text) => scope.nav.searchFor(text)}
      onManage={() => scope.screen.openSettings('searches')}
      savedMenu={(search) => [...saved.savedMenu(search), scope.side.favoriteItem({ search: search.id })]}
      recentMenu={saved.recentMenu}
      recentsMenu={saved.recentsMenu}
    />
  )
}

function mailSide(scope: SidebarScope) {
  const { folderOps, accounts, together } = scope
  const { folders, labels, unread, outbox, draftCounts, splitUnread, sharedUnread, desktop } = scope.data
  const { openSettings } = scope.screen
  const { view, show } = scope.looking
  const { takesThreads, dropThreads, labelMenu } = scope.triage
  const { splitsShown, inboxView, searches, moveSearch } = scope.saved
  const { inWindow } = scope.windows
  const { waitingCommands, showWaiting } = scope.outboxOps
  const { sidebar, saveSidebar, favorites, orderFavorites, favoriteItem } = scope.side
  const { collapsed, onCollapse } = arranged(scope)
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
      onCollapse={onCollapse}
      onOrderAccounts={(ids) => saveSidebar({ accounts: ids })}
      onOrderFolders={(id, paths) => saveSidebar({ folders: { ...sidebar.folders, [id]: paths } })}
      onMoveSplit={moveSearch}
      onSettings={(id) => openSettings('accounts', { name: 'settings', id })}
      folderMenu={folderOps.folderMenu}
      labels={labels}
      labelMenu={labelMenu}
      inWindow={inWindow}
      onAdd={() => openSettings('accounts', { name: 'email' })}
      onManage={() => openSettings('accounts')}
      conversations={{ fits: takesThreads, onDrop: dropThreads }}
      splits={splitsShown === 'sidebar' ? (inbox) => splitsIn(searches, inbox).map((s) => ({ id: s.id, name: s.name, unread: unreadIn(splitUnread, inbox, s.id, unread) })) : undefined}
      inboxUnread={(inbox) => (splitsIn(searches, inbox).length ? unreadIn(splitUnread, inbox, '', unread) : undefined)}
      favorites={{ list: favorites, searches, onSaved: scope.saved.openSaved, savedMenu: scope.saved.savedMenu, favoriteItem, onOrder: orderFavorites }}
    />
  )
}
