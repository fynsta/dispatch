import { Bell, BellOff, CalendarPlus, Check, ChevronDown, ChevronLeft, ChevronUp, CircleCheck, CirclePlus, Clock, FolderInput, Forward, Mail, MailOpen, PanelLeftClose, PanelLeftOpen, PanelRight, Reply, ReplyAll, Rss, ShieldAlert, SquareArrowOutUpRight, SquarePen, Star, Tag, Trash2, UserPlus } from 'lucide-react'
import type * as React from 'react'
import { size } from '../../../server/text/sizes.ts'
import { locale, number, roughly, t } from '../i18n'
import { poppedOut } from '../api'
import { HeadSlot, SectionHead } from '../components/SectionHead'
import { shown, titled } from '../keys'
import { fitting, HeadMore, PickAll } from '../components/Toolbar'
import { Action } from '../components/Action'
import { bytesOf, mailEntry } from '../list/entries'
import { actionOf, onConversations, type ConversationActionId } from './actions'
import type { AppLayoutScope } from './layout'

const listedHere = (scope: AppLayoutScope) => scope.section === 'mail' || scope.section === 'feeds'

export const headsSplit = (scope: AppLayoutScope) => scope.besideList && listedHere(scope)

export function headerBar(scope: AppLayoutScope) {
  const { title, subtitle, lone, arrived } = scope
  const { openThread } = scope.list
  const listed = listedHere(scope)
  if (headsSplit(scope)) return null
  return (
    <header ref={fitting} className="top">
      {poppedOut && arrived && !lone && sidebarSwitch(scope)}
      <HeadSlot place="title" />
      {listed && !lone && !openThread && <SectionHead title={title} subtitle={subtitle} />}
      {listed ? conversationActions(scope, openThread ? !lone && backToList(scope) : pickedInList(scope)) : <HeadSlot place="actions" />}
      <span className="spacer" />
      <HeadSlot place="controls" />
      {openThread && !scope.elsewhere && !lone && !scope.list.alone && stepThroughList(scope)}
      {conversationTools(scope)}
      <HeadMore />
    </header>
  )
}

export function listHead(scope: AppLayoutScope) {
  return (
    <header ref={fitting} className="top list-head">
      <HeadSlot place="title" />
      <SectionHead title={scope.title} subtitle={scope.subtitle} />
      <div className="actions">{pickedInList(scope)}</div>
      <span className="spacer" />
      <HeadMore />
    </header>
  )
}

export function readerBar(scope: AppLayoutScope) {
  return (
    <header ref={fitting} className="top reader-bar">
      {conversationActions(scope)}
      <span className="spacer" />
      {conversationTools(scope)}
      <HeadMore />
    </header>
  )
}

export const sidebarSwitch = (scope: AppLayoutScope) => actionButton(scope, 'sidebar', scope.side.sidebar.hidden ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />)

export function actionButton(scope: AppLayoutScope, id: string, icon: React.JSX.Element, className?: string) {
  const { label, available, run } = actionOf(id, scope)
  return <Action icon={icon} label={label} keys={scope.data.k(id)} disabled={!available} className={className} onClick={run} />
}

function conversationActions(scope: AppLayoutScope, lead?: React.ReactNode) {
  const { openThread } = scope.list
  const { tasks, mailOnly, labelling } = scope
  const list = scope.list.targets()
  const button = (id: ConversationActionId, icon: React.JSX.Element) => {
    const { label, available, run } = onConversations(id, list, scope.triage.acting)
    return <Action icon={icon} label={label} keys={scope.data.k(id)} disabled={!available} onClick={run} />
  }
  if (scope.list.ofFiles && !openThread)
    return (
      <div className="actions">
        {lead}
        {actionButton(scope, 'delete', <Trash2 size={18} />)}
      </div>
    )
  return (
    <div className="actions">
      {lead && (
        <>
          {lead}
          <span className="divider" />
        </>
      )}
      {mailOnly && button('done', <Check size={18} />)}
      {button('delete', <Trash2 size={18} />)}
      {mailOnly && button('snooze', <Clock size={18} />)}
      {button('star', <Star size={18} className={list.length && list.every((t) => t.starred) ? 'star' : undefined} />)}
      {openThread && tasks.tasksOn && button('task', <CircleCheck size={18} />)}
      {button('read', list.some((t) => !t.seen) ? <MailOpen size={18} /> : <Mail size={18} />)}
      {openThread && !mailOnly && actionButton(scope, 'forward', <Forward size={18} />)}
      {mailOnly && (
        <span className="group occasional">
          <span className="divider" />
          {button('move', <FolderInput size={18} />)}
          {labelling && button('label', <Tag size={18} />)}
          {openThread && button('mute', list.every(scope.triage.isMuted) ? <Bell size={18} /> : <BellOff size={18} />)}
          {button('spam', <ShieldAlert size={18} />)}
        </span>
      )}
      {openThread && mailOnly && (
        <span className="group optional">
          <span className="divider" />
          {actionButton(scope, 'reply', <Reply size={18} />)}
          {actionButton(scope, 'reply-all', <ReplyAll size={18} />)}
          {actionButton(scope, 'forward', <Forward size={18} />)}
        </span>
      )}
    </div>
  )
}

function backToList(scope: AppLayoutScope) {
  const { alone, close } = scope.list
  const keys = scope.data.k('back')
  const label = alone ? t('Back') : t('Back to {folder}', { folder: scope.title })
  return (
    <button type="button" className="back-to-list" aria-label={label} title={titled(label, keys && shown(keys))} onClick={close}>
      <ChevronLeft size={18} />
      <span>{alone ? t('Back') : scope.title}</span>
    </button>
  )
}

function pickedInList(scope: AppLayoutScope) {
  const { all, entries, checked, pickAll, setChecked, gathering, largestFirst } = scope.list
  const { picked } = scope
  const chosen = all?.map(mailEntry) ?? entries.filter((e) => checked.has(e.id))
  const bytes = largestFirst ? chosen.reduce((sum, e) => sum + bytesOf(e), 0) : 0
  return (
    <>
      <PickAll picked={picked} total={all ? all.length : entries.length} onPick={() => pickAll()} onClear={() => setChecked(new Set())} />
      {picked > 0 && <span className="picked">{gathering ? t('Selecting all…') : [t('{n} selected', { n: picked }), bytes && size(bytes, { t, locale })].filter(Boolean).join(' · ')}</span>}
    </>
  )
}

function stepThroughList(scope: AppLayoutScope) {
  const { k } = scope.data
  const { index, threads, unloaded, step, hasMore } = scope.list
  return (
    <div className="actions dispensable">
      <span className="position">{t('{n} of {total}', { n: number(index + 1), total: roughly(threads.length + unloaded) })}</span>
      <Action icon={<ChevronUp size={18} />} label={t('Previous')} keys={k('previous')} disabled={index === 0} onClick={() => step(-1)} />
      <Action icon={<ChevronDown size={18} />} label={t('Next')} keys={k('next')} disabled={index === threads.length - 1 && !hasMore} onClick={() => step(1)} />
    </div>
  )
}

function conversationTools(scope: AppLayoutScope) {
  const { desktop } = scope.data
  const thread = scope.list.openThread && !scope.elsewhere
  return (
    <>
      {thread && scope.people.personThread && actionButton(scope, 'person-panel', <PanelRight size={18} />, 'dispensable')}
      {desktop.windows && !poppedOut && scope.windows.conversationHere() && (
        <Action icon={<SquareArrowOutUpRight size={18} />} label={t('Open the conversation in a new window')} keys={scope.data.k('window-open')} className="dispensable" onClick={() => scope.windows.openHereInWindow()} />
      )}
    </>
  )
}

export function composeButton(scope: AppLayoutScope) {
  const fresh = newAction(scope)
  return (
    <button className="compose" title={titled(fresh.label, scope.data.k(fresh.key))} aria-label={fresh.label} onClick={fresh.run}>
      {fresh.icon}
      <span>{fresh.label}</span>
    </button>
  )
}

function newAction(scope: AppLayoutScope) {
  const { section, inFeeds, people } = scope
  const { openThread } = scope.list
  const shortcut = (key: string) => ({ key, run: () => scope.runShortcut(key) })
  if (section === 'calendar') return { label: t('New event…'), icon: <CalendarPlus size={17} />, ...shortcut('calendar-new') }
  if (section === 'tasks') return { label: t('New task…'), icon: <CirclePlus size={17} />, ...shortcut('task-new') }
  if (section === 'people' && !openThread) return { ...actionOf('people-new', scope), key: 'people-new', icon: people.markedPeople.length || people.shownGroup ? <SquarePen size={17} /> : <UserPlus size={17} /> }
  if (inFeeds && !openThread) return { label: t('Subscribe…'), icon: <Rss size={17} />, ...shortcut('compose') }
  return { label: t('Compose'), icon: <SquarePen size={17} />, ...shortcut('compose') }
}
