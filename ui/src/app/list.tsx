import type { RefObject } from 'react'
import { shortName } from '../../../server/accounts/names.ts'
import { t } from '../i18n'
import { unreadIn } from '../search/searches'
import { SplitBanner, SplitTabs } from '../mail/Splits'
import { emptyKindOf } from '../components/EmptyArt'
import { MessageList } from '../mail/MessageList'
import { AccountMark } from '../components/AccountMark'
import { StorageUsed } from '../components/StorageUsed'
import type { Account } from '../../../server/api/accounts.ts'
import { EntryRow } from '../list/EntryRow'
import { mailId } from '../list/entries'
import { ResultsHead } from '../search/ResultsHead'
import { Sought } from '../search/Marked'
import { shown } from '../keys'
import type { Thread } from '../mail/threads'
import { isFeed } from '../mail/threadFacts'
import { taskMark } from '../tasks/tasks'
import { trashesOfView } from './folders'
import type { AppScope } from './scope'
import { listKey } from './view'
import { onConversations } from './actions'
import { useEmptied } from '../useEmptied'

export function MailList(scope: AppListScope) {
  const { splits, splitsShown, splitShown, inboxView, showSplit, splitOff, moveSearch, doneWithAll } = scope.saved
  const { search, view, viewRole } = scope.looking
  const { splitUnread, unread, k, isOwn, folderLabelOf, notify, settings, folders, saveSettings, accountOf } = scope.data
  const { threads, entries, selectedId, select, selectThread, isChecked, check, sizes, loading, hasMore, loadMore, largestFirst, ofFiles } = scope.list
  const { shownLabels, wakeOf, hasDraft, hasAnswer, hasForward, openRowMenu, dragRows, dragEnd, markRead, openInBrowser, acting } = scope.triage
  const { searching, showLabel } = scope.nav
  const { setOverlay } = scope.screen
  const { picked, accounts, title, inFeeds, feedIcons, openedOut, open, openEntry, tasks, folderOps, folderOfView, results, besideList, hovered, fetchAhead, largeFiles } = scope
  const trashes = search ? [] : trashesOfView(view, accounts, folders, folderOfView)

  function clickRow(i: number) {
    const thread = threads[i]
    if (!thread || !isFeed(thread) || settings.feedClick !== 'page' || !thread.latest.link) return open(i)
    selectThread(thread)
    openInBrowser([thread])
    if (!thread.seen) markRead([thread.latest])
  }

  function accountTag(accountId: string) {
    const account = accountOf(accountId)
    return account && { label: shortName(account, accounts), account }
  }

  function taskMarkOf(thread: Thread) {
    const task = tasks.taskOf(thread)
    return task && taskMark(task)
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
    <Sought value={search}>
    <MessageList
      threads={threads}
      selectedId={selectedId}
      checked={isChecked}
      selecting={picked > 0}
      isOwn={isOwn}
      accountTag={accounts.length > 1 && !view.account ? accountTag : undefined}
      folderLabel={search || view.label ? (thread) => (thread.folder === (view.folder ?? 'INBOX') ? undefined : folderLabelOf(thread.accountId, thread.folder)) : undefined}
      labels={(thread) => shownLabels(thread.accountId, thread.labels.filter((l) => l !== view.label && !(thread.folder === view.folder && l === view.folder)))}
      onLabel={(thread, path) => showLabel(thread.accountId, path)}
      feedIcon={inFeeds ? (thread) => feedIcons.get(thread.latest.feed ?? '') : undefined}
      wake={viewRole === 'snoozed' ? wakeOf : undefined}
      drafted={hasDraft}
      sent={viewRole === 'sent' && !search}
      answered={hasAnswer}
      forwarded={hasForward}
      size={(thread) => sizes[thread.sizeKey]}
      showsBytes={largestFirst}
      openedOut={openedOut}
      onOpenMessage={open}
      task={taskMarkOf}
      loading={loading && (!searching || results.mailShown)}
      hasMore={hasMore && (!searching || results.mailShown)}
      empty={search ? t('Nothing matches.') : ofFiles ? t('No large attachments.') : cleared ? t('All done. {folder} is empty.', { folder: title }) : t('{folder} is empty.', { folder: title })}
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
          onMenu={entry.kind === 'file' ? (x, y) => largeFiles.openMenu(entry, x, y) : undefined}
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
              order={settings.searchOrder}
              onOrder={(searchOrder) => saveSettings({ searchOrder })}
            />
          )}
          {ofFiles && <StorageBanner accounts={view.account ? accounts.filter((a) => a.id === view.account) : accounts} />}
          {splitShown && !search && (
            <SplitBanner
              split={splitShown}
              onDone={() => doneWithAll().catch((e) => notify(e.message))}
              onEdit={() => setOverlay({ name: 'settings', section: 'searches' })}
            />
          )}
          {trashes.length > 0 && <TrashBanner everyAccount={!!view.role} onClear={() => folderOps.clearTrash(trashes)} />}
        </>
      }
      onOpen={clickRow}
      onOpenFile={scope.files.showFileNamed}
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
    </Sought>
    </>
  )
}

function StorageBanner({ accounts }: { accounts: Account[] }) {
  return (
    <div className="storage-banner">
      {accounts.map((account) => (
        <StorageUsed key={account.id} account={account}>
          {accounts.length > 1 ? <><AccountMark account={account} /> {shortName(account, accounts)}</> : t('Storage used')}
        </StorageUsed>
      ))}
    </div>
  )
}

function TrashBanner({ everyAccount, onClear }: { everyAccount: boolean; onClear: () => void }) {
  return (
    <div className="list-banner">
      <span>{everyAccount ? t('Messages in every account’s Trash can be deleted for good.') : t('Messages in Trash can be deleted for good.')}</span>
      <button className="link" onClick={onClear}>
        {everyAccount ? t('Clear Trash of all accounts…') : t('Clear Trash…')}
      </button>
    </div>
  )
}

type AppListScope = Pick<
  AppScope,
  | 'saved' | 'looking' | 'data' | 'list' | 'triage' | 'nav' | 'screen' | 'picked' | 'accounts' | 'title' | 'inFeeds'
  | 'feedIcons' | 'openedOut' | 'open' | 'openEntry' | 'tasks' | 'folderOps' | 'folderOfView' | 'results' | 'besideList' | 'files' | 'largeFiles'
> & {
  hovered: RefObject<Thread | null>
  fetchAhead: () => void
}
