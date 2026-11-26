import type { RefObject } from 'react'
import { hueOf } from '../../../server/colors.ts'
import { shortName } from '../../../server/accounts/names.ts'
import { t } from '../i18n'
import { unreadIn } from '../mail/searches'
import { SplitBanner, SplitTabs } from '../mail/Splits'
import { emptyKindOf } from '../components/EmptyArt'
import { MessageList } from '../mail/MessageList'
import { EntryRow } from '../list/EntryRow'
import { mailId } from '../list/entries'
import { ResultsHead } from '../search/ResultsHead'
import { shown } from '../keys'
import { labelsOn, sizeKey, type Thread } from '../mail/threads'
import { isFeed } from '../mail/threadFacts'
import { taskMark } from '../tasks/tasks'
import type { Trash } from '../mail/FolderDialogs'
import type { AppScope } from './scope'
import { listKey } from './view'
import { onConversations } from './actions'
import { useEmptied } from '../useEmptied'

export function MailList(scope: AppListScope) {
  const { splits, splitsShown, splitShown, inboxView, showSplit, splitOff, moveSearch, doneWithAll } = scope.saved
  const { search, view, viewRole } = scope.looking
  const { splitUnread, unread, k, isOwn, folderLabelOf, notify, settings, folders } = scope.data
  const { threads, entries, selectedId, select, selectThread, isChecked, check, sizes, loading, hasMore, loadMore } = scope.list
  const { shownLabels, wakeOf, hasDraft, hasAnswer, hasForward, openRowMenu, dragRows, dragEnd, flag, openInBrowser, acting } = scope.triage
  const { searching, showLabel } = scope.nav
  const { setOverlay } = scope.screen
  const { picked, accounts, title, inFeeds, feedIcons, openedOut, open, openEntry, tasks, people, folderOps, folderOfView, results, besideList, hovered, fetchAhead } = scope
  const { saveSettings } = scope.data
  const { accountOf } = scope.data
  const accountOfView = accountOf(view.account)
  const trashesOfView: Trash[] = search
    ? []
    : view.role === 'trash'
      ? accounts.flatMap((a) => (folders[a.id] ?? []).filter((f) => f.role === 'trash').map((folder) => ({ account: a, folder })))
      : accountOfView && folderOfView?.role === 'trash'
        ? [{ account: accountOfView, folder: folderOfView }]
        : []

  function clickRow(i: number) {
    const thread = threads[i]
    if (!thread || !isFeed(thread) || settings.feedClick !== 'page' || !thread.latest.link) return open(i)
    selectThread(thread)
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
      selectedId={selectedId}
      checked={isChecked}
      selecting={picked > 0}
      isOwn={isOwn}
      accountTag={accounts.length > 1 && !view.account ? (id) => {
            const account = accountOf(id)
            return account ? { label: shortName(account, accounts), hue: hueOf(account) } : undefined
          } : undefined}
      folderLabel={search || view.label ? (thread) => (thread.folder === (view.folder ?? 'INBOX') ? undefined : folderLabelOf(thread.accountId, thread.folder)) : undefined}
      labels={(thread) => shownLabels(thread.accountId, labelsOn(thread.messages).filter((l) => l !== view.label && !(thread.folder === view.folder && l === view.folder)))}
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
      loading={loading && (!searching || results.mailShown)}
      hasMore={hasMore && (!searching || results.mailShown)}
      empty={search ? t('Nothing matches.') : cleared ? t('All done. {folder} is empty.', { folder: title }) : t('{folder} is empty.', { folder: title })}
      emptied={cleared}
      emptyKind={search ? 'search' : inFeeds ? 'folder' : emptyKindOf(viewRole)}
      entries={entries}
      entryRow={(entry) => (
        <EntryRow
          entry={entry}
          selected={entry.id === selectedId}
          checked={scope.list.checked.has(entry.id)}
          selecting={picked > 0}
          onCheck={(range) => check(entry.id, range)}
          context={{ lists: tasks.taskData?.lists ?? [], accounts, isOwn }}
          onOpen={() => (select(entry.id), besideList || openEntry(entry))}
        />
      )}
      banner={
        <>
          {searching && (
            <ResultsHead
              scope={results.scope}
              counts={results.counts}
              more={hasMore}
              onScope={results.setScope}
              order={settings.searchOrder ?? 'best'}
              onOrder={(searchOrder) => saveSettings({ searchOrder })}
            />
          )}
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
      onCheck={(i, range) => check(mailId(threads[i]), range)}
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

type AppListScope = Pick<
  AppScope,
  | 'saved' | 'looking' | 'data' | 'list' | 'triage' | 'nav' | 'screen' | 'picked' | 'accounts' | 'title' | 'inFeeds'
  | 'feedIcons' | 'openedOut' | 'open' | 'openEntry' | 'tasks' | 'people' | 'folderOps' | 'folderOfView' | 'results' | 'besideList'
> & {
  hovered: RefObject<Thread | null>
  fetchAhead: () => void
}
