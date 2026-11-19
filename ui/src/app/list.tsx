import { t } from '../i18n'
import { unreadIn } from '../mail/searches'
import { SplitBanner, SplitTabs } from '../mail/Splits'
import { emptyKindOf } from '../components/EmptyArt'
import { Found, type FoundElse } from '../mail/Found'
import { MessageList } from '../mail/MessageList'
import type { View } from '../mail/Sidebar'
import { shown } from '../keys'
import { labelsOn, sizeKey, type Thread } from '../mail/threads'
import { taskMark } from '../tasks/tasks'
import { folderActions } from './folders'
import type { Overlay, Trash } from './shared'
import { useOpenedOut } from './useOpenedOut'
import { useCalendar } from './useCalendar'
import { listKey, useMailList } from './useMailList'
import { useLayoutEffect, useRef, useState } from 'react'
import { usePeople } from './usePeople'
import { useSearches } from './useSearches'
import { useTasks } from './useTasks'
import { useTriage } from './useTriage'
import type * as React from 'react'
import type { Account } from '../../../server/api/accounts.js'
import type { Person } from '../../../server/api/mail.js'
import type { Occurrence } from '../../../server/api/calendar.js'

/** The message list (replacing the reader, or beside/above it), with an inbox's splits as tabs above it; the tabs stay while a split is empty or loading. */
export function MailList(scope: AppListScope) {
  const {
    splits, splitsShown, search, splitShown, splitUnread, inboxView, unread, k, showSplit, splitOff, moveSearch, threads,
    index, checked, picked, isOwn, accounts, view, tagOf, folderLabelOf, shownLabels, showLabel, inFeeds,
    feedIcons, viewRole, wakeOf, hasDraft, isDoneless, hasAnswer, hasForward, sizes, openedOut, open, tasks,
    loading, hasMore, title, searching, found, calendar, people, openEvent, doneWithAll, notify, setOverlay,
    trashesOfView, folderOps, clickRow, openRowMenu, hovered, fetchAhead, onCheck, dragRows, dragEnd, loadMore,
    markDone, star, remove
  } = scope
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
            const account = accounts.find((a) => a.id === id)
            return account ? tagOf(account) : undefined
          } : undefined}
      folderLabel={search ? (thread) => (thread.folder === (view.folder ?? 'INBOX') ? undefined : folderLabelOf(thread.accountId, thread.folder)) : undefined}
      labels={(thread) => shownLabels(thread.accountId, labelsOn(thread.messages).filter((l) => !(thread.folder === view.folder && l === view.folder)))}
      onLabel={(thread, path) => showLabel(thread.accountId, path)}
      feedIcon={inFeeds ? (thread) => feedIcons.get(thread.latest.feed ?? '') : undefined}
      wake={viewRole === 'snoozed' ? wakeOf : undefined}
      drafted={hasDraft}
      doneless={isDoneless}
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
      onDone={(thread) => markDone([thread])}
      onStar={(thread) => star([thread])}
      onDelete={(thread) => remove([thread], t('Deleted'))}
    />
    </>
  )
}

/** Whether the list `key` names was emptied while it showed, rather than loaded empty. */
function useEmptied(key: string, count: number, loading: boolean) {
  const [emptied, setEmptied] = useState(false)
  const last = useRef({ key, count, loading })
  useLayoutEffect(() => {
    const was = last.current
    last.current = { key, count, loading }
    if (was.key !== key || count) setEmptied(false)
    else if (was.count && !was.loading && !loading) setEmptied(true)
  }, [key, count, loading])
  return emptied
}

export type AppListScope = {
  splits: ReturnType<typeof useSearches>['splits']
  splitsShown: ReturnType<typeof useSearches>['splitsShown']
  search: string
  splitShown: ReturnType<typeof useSearches>['splitShown']
  splitUnread: Record<string, Record<string, number>>
  inboxView: ReturnType<typeof useSearches>['inboxView']
  unread: Record<string, number>
  k: (id: string) => string
  showSplit: ReturnType<typeof useSearches>['showSplit']
  splitOff: ReturnType<typeof useSearches>['splitOff']
  moveSearch: ReturnType<typeof useSearches>['moveSearch']
  threads: ReturnType<typeof useMailList>['threads']
  index: ReturnType<typeof useMailList>['index']
  checked: ReturnType<typeof useMailList>['checked']
  picked: number
  isOwn: (p: Person) => boolean
  accounts: Account[]
  view: View
  tagOf: (a: Account) => { label: string; hue: number; }
  folderLabelOf: (accountId: string, path: string) => string
  shownLabels: ReturnType<typeof useTriage>['shownLabels']
  showLabel: (accountId: string, path: string) => void
  inFeeds: boolean
  feedIcons: Map<string, string | null | undefined>
  viewRole: string | null
  wakeOf: ReturnType<typeof useTriage>['wakeOf']
  hasDraft: ReturnType<typeof useTriage>['hasDraft']
  isDoneless: ReturnType<typeof useTriage>['isDoneless']
  hasAnswer: ReturnType<typeof useTriage>['hasAnswer']
  hasForward: ReturnType<typeof useTriage>['hasForward']
  sizes: ReturnType<typeof useMailList>['sizes']
  openedOut: ReturnType<typeof useOpenedOut>
  open: (i: number, at?: string) => Promise<void> | undefined
  tasks: ReturnType<typeof useTasks>
  loading: ReturnType<typeof useMailList>['loading']
  hasMore: ReturnType<typeof useMailList>['hasMore']
  title: string
  searching: "" | boolean
  found: FoundElse
  calendar: ReturnType<typeof useCalendar>
  people: ReturnType<typeof usePeople>
  openEvent: (o: Occurrence) => void
  doneWithAll: ReturnType<typeof useSearches>['doneWithAll']
  notify: (text: string, undo?: boolean, duration?: number) => void
  setOverlay: React.Dispatch<React.SetStateAction<Overlay>>
  trashesOfView: Trash[]
  folderOps: ReturnType<typeof folderActions>
  clickRow: (i: number) => Promise<void> | undefined
  openRowMenu: ReturnType<typeof useTriage>['openRowMenu']
  hovered: React.RefObject<Thread | null>
  fetchAhead: () => void
  onCheck: ReturnType<typeof useMailList>['onCheck']
  dragRows: ReturnType<typeof useTriage>['dragRows']
  dragEnd: ReturnType<typeof useTriage>['dragEnd']
  loadMore: ReturnType<typeof useMailList>['loadMore']
  markDone: ReturnType<typeof useTriage>['markDone']
  star: ReturnType<typeof useTriage>['star']
  remove: ReturnType<typeof useTriage>['remove']
}
