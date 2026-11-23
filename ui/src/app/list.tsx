import type { RefObject } from 'react'
import { hueOf } from '../../../server/colors.ts'
import { shortName } from '../../../server/accounts/names.ts'
import { t } from '../i18n'
import { unreadIn } from '../mail/searches'
import { SplitBanner, SplitTabs } from '../mail/Splits'
import { emptyKindOf } from '../components/EmptyArt'
import { Found, type FoundElse } from '../mail/Found'
import { MessageList } from '../mail/MessageList'
import { shown } from '../keys'
import { labelsOn, sizeKey, type Thread } from '../mail/threads'
import { isFeed } from '../mail/threadFacts'
import { taskMark } from '../tasks/tasks'
import type { Trash } from '../mail/FolderDialogs'
import type { AppScope } from './scope'
import { listKey } from './view'
import { onConversations } from './actions'
import { useEmptied } from '../useEmptied'

/** The message list (replacing the reader, or beside/above it), with an inbox's splits as tabs above it; the tabs stay while a split is empty or loading. */
export function MailList(scope: AppListScope) {
  const { splits, splitsShown, splitShown, inboxView, showSplit, splitOff, moveSearch, doneWithAll } = scope.saved
  const { search, view, viewRole } = scope.looking
  const { splitUnread, unread, k, isOwn, folderLabelOf, notify, settings, folders } = scope.data
  const { threads, index, checked, sizes, loading, hasMore, onCheck, loadMore, setSelectedId } = scope.list
  const { shownLabels, wakeOf, hasDraft, hasAnswer, hasForward, openRowMenu, dragRows, dragEnd, flag, openInBrowser, acting } = scope.triage
  const { searching, showLabel, openEvent } = scope.nav
  const { setOverlay } = scope.screen
  const { picked, accounts, title, inFeeds, feedIcons, openedOut, open, tasks, calendar, people, folderOps, folderOfView, found, hovered, fetchAhead } = scope
  // Outside a search, an account's Trash offers Clear Trash over its list; the All accounts Trash clears all of them.
  const { accountOf } = scope.data
  const accountOfView = accountOf(view.account)
  const trashesOfView: Trash[] = search
    ? []
    : view.role === 'trash'
      ? accounts.flatMap((a) => (folders[a.id] ?? []).filter((f) => f.role === 'trash').map((folder) => ({ account: a, folder })))
      : accountOfView && folderOfView?.role === 'trash'
        ? [{ account: accountOfView, folder: folderOfView }]
        : []

  /** Opens the row, or for a feed item opens its page in the browser (and marks it read) when Settings → Feeds says so. */
  function clickRow(i: number) {
    const thread = threads[i]
    if (!thread || !isFeed(thread) || settings.feedClick !== 'page' || !thread.latest.link) return open(i)
    setSelectedId(thread.latest.id)
    openInBrowser([thread])
    if (!thread.seen) flag([thread.latest], 'seen', true)
  }

  const cleared = useEmptied(listKey(view, search), threads.length, loading) && viewRole === 'inbox' && !inFeeds && !search
  return (
    <>
    {splits.length > 0 && splitsShown === 'tabs' && !search && (
      <SplitTabs
        splits={splits}
        current={splitShown?.id}
        unread={(split) => unreadIn(splitUnread, inboxView, split, unread)}
        keyOf={(n) => k(`split-${n}`) && shown(k(`split-${n}`)!)}
        onPick={showSplit}
        onMove={moveSearch}
        onAdd={() => splitOff()}
      />
    )}
    <MessageList
      threads={threads}
      index={index}
      checked={(thread) => checked.has(thread.id)}
      selecting={picked > 0}
      isOwn={isOwn}
      accountTag={accounts.length > 1 && !view.account ? (id) => {
            // Feed rows still shown while the view changes belong to no account.
            const account = accountOf(id)
            return account ? { label: shortName(account, accounts), hue: hueOf(account) } : undefined
          } : undefined}
      folderLabel={search ? (thread) => (thread.folder === (view.folder ?? 'INBOX') ? undefined : folderLabelOf(thread.accountId, thread.folder)) : undefined}
      labels={(thread) => shownLabels(thread.accountId, labelsOn(thread.messages).filter((l) => !(thread.folder === view.folder && l === view.folder)))}
      onLabel={(thread, path) => showLabel(thread.accountId, path)}
      feedIcon={inFeeds ? (thread) => feedIcons.get(thread.latest.feed ?? '') : undefined}
      wake={viewRole === 'snoozed' ? wakeOf : undefined}
      drafted={hasDraft}
      sent={viewRole === 'sent' && !search}
      answered={hasAnswer}
      forwarded={hasForward}
      size={(thread) => sizes[sizeKey(thread)]}
      openedOut={{
        isOpen: openedOut.isOpen,
        messagesOf: openedOut.messagesOf,
        onToggle: openedOut.toggle,
        onOpenAt: (i, m) => open(i, m.id),
      }}
      task={(thread) => {
        const task = tasks.taskOf(thread)
        return task && taskMark(task)
      }}
      loading={loading}
      hasMore={hasMore}
      empty={search ? t('Nothing matches.') : cleared ? t('All done. {folder} is empty.', { folder: title }) : t('{folder} is empty.', { folder: title })}
      emptied={cleared}
      emptyKind={search ? 'search' : inFeeds ? 'folder' : emptyKindOf(viewRole)}
      found={
        searching &&
        found.events.length + found.tasks.length + found.people.length > 0 && (
          <Found
            found={found}
            calendars={calendar.calendars}
            lists={tasks.taskData?.lists ?? []}
            accounts={accounts}
            onEvent={openEvent}
            onTask={(task) => tasks.showTask(task.id)}
            onPerson={people.showPerson}
          />
        )
      }
      banner={
        <>
          {splitShown && !search && (
            <SplitBanner
              split={splitShown}
              onDone={() => doneWithAll().catch((e) => notify(e.message))}
              onEdit={() => setOverlay({ name: 'settings', section: 'searches' })}
            />
          )}
          {trashesOfView.length > 0 && (
            <div className="list-banner">
              <span>{view.role ? t('Messages in every account’s Trash can be deleted for good.') : t('Messages in Trash can be deleted for good.')}</span>
              <button className="link" onClick={() => folderOps.clearTrash(trashesOfView)}>
                {view.role ? t('Clear Trash of all accounts') : t('Clear Trash')}
              </button>
            </div>
          )}
        </>
      }
      onOpen={clickRow}
      onMenu={openRowMenu}
      onHover={(thread) => ((hovered.current = thread), fetchAhead())}
      onCheck={onCheck}
      onDrag={dragRows}
      onDragEnd={dragEnd}
      onMore={loadMore}
      quick={(thread) => ({
        done: onConversations('done', [thread], acting),
        read: onConversations('read', [thread], acting),
        delete: onConversations('delete', [thread], acting),
        star: onConversations('star', [thread], acting),
      })}
    />
    </>
  )
}

/** What the list reads of App's scope, plus what is found besides mail and the row under the pointer. */
type AppListScope = Pick<
  AppScope,
  | 'saved' | 'looking' | 'data' | 'list' | 'triage' | 'nav' | 'screen' | 'picked' | 'accounts' | 'title' | 'inFeeds'
  | 'feedIcons' | 'openedOut' | 'open' | 'tasks' | 'calendar' | 'people' | 'folderOps' | 'folderOfView'
> & {
  found: FoundElse
  hovered: RefObject<Thread | null>
  /** Fetches what is likely to open next. */
  fetchAhead: () => void
}
