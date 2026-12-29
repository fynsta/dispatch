import { FEEDS } from '../../../server/mail/listed.ts'
import { CalendarSidebar } from '../calendar/CalendarSidebar'
import { AccountSign } from '../mail/AccountSign'
import { FeedsSidebar } from '../mail/FeedsSidebar'
import { Sidebar } from '../mail/Sidebar'
import { PeopleSidebar } from '../people/PeopleSidebar'
import { vipRows } from '../people/contactList'
import { TasksSidebar } from '../tasks/TasksSidebar'
import { SearchesSidebar } from '../search/SearchesSidebar'
import { calendarMenus } from './calendarMenus'
import type { AppScope } from './scope'
import type { OrderName } from '../order'
import { accountMenu } from './accountMenu'

export type SidebarScope = Pick<
  AppScope,
  | 'folderOps' | 'feedOps' | 'calendar' | 'tasks' | 'people' | 'section' | 'data' | 'screen' | 'looking' | 'triage' | 'saved'
  | 'windows' | 'outboxOps' | 'booking' | 'accounts' | 'side' | 'together' | 'nav' | 'composer'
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
  const { order, collapsed } = side.sidebar
  return {
    collapsed,
    onCollapse: side.collapse,
    order,
    onOrder: (name: OrderName, keys: string[]) => side.saveSidebar(name === 'accounts' ? { accounts: keys } : { order: { ...order, [name]: keys } }),
  }
}

function calendarSide(scope: SidebarScope) {
  const { calendar, tasks, accounts } = scope
  const { setOverlay, openSettings } = scope.screen
  const { collapsed, onCollapse, onOrder } = arranged(scope)
  const { menu, showCalendars, showTasks } = calendarMenus(scope)
  return (
    <CalendarSidebar
      calendars={calendar.calendars}
      accounts={accounts}
      onOrder={onOrder}
      collapsed={collapsed}
      onCollapse={onCollapse}
      shown={calendar.viewed}
      onDay={(day) => calendar.calendarView.current?.show(day)}
      onShown={(c, shown) => showCalendars([c], shown)}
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
      counts={{ all: people.everyone?.length, unanswered: counted('unanswered'), saved: counted('saved'), vips: vipRows(scope.data.settings.notifications.vips, people.everyone ?? []).length, birthdays: counted('birthday') }}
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
      recent={scope.data.settings.recentSearches}
      shown={saved.shownSaved}
      query={query}
      collapsed={collapsed}
      onCollapse={onCollapse}
      onSaved={saved.openSaved}
      onRecent={(text) => scope.nav.searchFor(text)}
      onRemoveSaved={saved.removeSaved}
      onForgetRecent={saved.forgetRecent}
      onManage={() => scope.screen.openSettings('searches')}
      savedMenu={(search) => [...saved.savedMenu(search), scope.side.favoriteItem({ search: search.id })]}
      recentMenu={saved.recentMenu}
      recentsMenu={saved.recentsMenu}
    />
  )
}

function mailSide(scope: SidebarScope) {
  const { folderOps, accounts, together } = scope
  const { folders, labels, unread, outbox, downloading, draftCounts, sharedUnread } = scope.data
  const { openSettings } = scope.screen
  const { view, show } = scope.looking
  const { takesThreads, dropThreads, labelMenu } = scope.triage
  const { splitsShown, inboxView, searches, moveSearch, splitRows, inboxUnread } = scope.saved
  const { inWindow } = scope.windows
  const { waitingAccounts, showWaiting } = scope.outboxOps
  const { sidebar, saveSidebar, favorites, orderFavorites, favoriteItem } = scope.side
  const { collapsed, onCollapse, onOrder } = arranged(scope)
  const waiting = waitingAccounts()
  return (
    <Sidebar
      accounts={accounts}
      folders={folders}
      unread={unread}
      accountSign={(id) => (
        <AccountSign offline={outbox.offline.includes(id)} cutOff={outbox.cutOff} waiting={waiting.includes(id)} downloading={downloading.includes(id)} onWaiting={() => showWaiting(id)} />
      )}
      drafts={draftCounts}
      sharedUnread={sharedUnread}
      view={splitsShown === 'sidebar' ? view : inboxView}
      together={together}
      collapsed={collapsed}
      folderOrder={sidebar.folders}
      onView={show}
      onCollapse={onCollapse}
      onOrderAccounts={(ids) => onOrder('accounts', ids)}
      onOrderFolders={(id, paths) => saveSidebar({ folders: { ...sidebar.folders, [id]: paths } })}
      onMoveSplit={moveSearch}
      accountMenu={(id) => accountMenu(scope, id)}
      folderMenu={folderOps.folderMenu}
      labels={labels}
      labelMenu={labelMenu}
      inWindow={inWindow}
      onAdd={() => openSettings('accounts', { name: 'email' })}
      onManage={() => openSettings('accounts')}
      conversations={{ fits: takesThreads, onDrop: dropThreads }}
      splits={splitsShown === 'sidebar' ? splitRows : undefined}
      inboxUnread={inboxUnread}
      favorites={{ list: favorites, searches, onSaved: scope.saved.openSaved, savedMenu: scope.saved.savedMenu, favoriteItem, onOrder: orderFavorites }}
    />
  )
}
