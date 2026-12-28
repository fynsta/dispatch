import { Fragment, useContext, useRef, useState, type KeyboardEvent } from 'react'
import { t } from '../i18n'
import { byId, COMPOSING, EDITING, type Keymap } from '../../../server/keys.ts'
import { findsShortcut, Keys, shown } from '../keys'
import { Dialog } from './Dialog'
import { SheetSearch } from './SheetSearch'
import { phrase } from '../../../server/text/i18n.ts'
import { scrollBox, type Scroll } from '../scrolling'

type More = { then?: true; also?: string; where?: string }

type Line = [string[] | string, string, More?]

const READING: More = { where: phrase('reading') }
const IN_APP: More = { where: phrase('in the app') }
const ANYWHERE: More = { where: phrase('anywhere') }

type Group = [string, Line[], 'typed'?]

const one = (id: string, more?: More): Line => [[id], byId.get(id)!.label, more]
const each = (...ids: string[]) => ids.map((id) => one(id))

export const GROUPS: Group[] = [
  [
    phrase('Move around'),
    [
      [['next', 'previous'], phrase('Next / previous'), { also: '↓ / ↑' }],
      one('open', { also: '↵' }),
      one('back', { also: 'Esc' }),
      ['Tab / ⇧Tab', phrase('Next / previous inbox')],
      [['split-1', 'split-2', 'split-3'], phrase('Tabs of a split inbox: Inbox, then each split')],
      [['open-out', 'fold-in'], phrase('Show / hide a conversation’s messages in the list')],
      one('select'),
      [['select-next', 'select-previous'], phrase('Select the next / previous too')],
      one('select-all'),
      [['next-message', 'previous-message'], phrase('Next / previous message'), READING],
      [['scroll-down', 'scroll-up'], phrase('Scroll down / up'), READING],
      [['page-down', 'page-up'], phrase('Page down / up'), READING],
      [['scroll-start', 'scroll-end'], phrase('Top / bottom'), READING],
      [['open-all'], phrase('Open or fold all'), READING],
      [['recipients'], phrase('Show all recipients'), READING],
      [['files'], phrase('Go to the attachments; then ← / → between them'), READING],
      [['find-in'], phrase('Find in the conversation, or in a PDF shown; then ↵ / ⇧↵ next / previous'), READING],
      one('search'),
      one('palette'),
      one('ai'),
      one('refresh'),
      one('shortcuts'),
      [['go-back', 'go-ahead'], phrase('Back / forward to where you were')],
      one('sidebar'),
      one('person-panel', READING),
      [['person-previous', 'person-next'], phrase('Previous / next person'), READING],
      one('person-into'),
      one('day-panel'),
      one('menu'),
      [['person-into', 'menu'], phrase('What to do with the person shown'), { then: true, ...READING }],
      one('person-menu'),
      one('settings'),
      one('window-new', IN_APP),
      one('window-open', IN_APP),
      ['⌘+ / ⌘− / ⌘0', phrase('Larger / smaller / actual size'), IN_APP],
    ],
  ],
  [
    phrase('Act'),
    [
      ...each('done', 'snooze', 'delete', 'star', 'read', 'mute', 'move', 'label', 'spam', 'unsubscribe', 'undo'),
      one('print', READING),
      ...each('source', 'browser', 'save-attachments', 'save-pdf', 'save-eml', 'save-mbox', 'import-mail', 'export-folder', 'filters', 'autoreply', 'new-folder', 'save-search', 'compose'),
      one('compose-window', IN_APP),
      [['reply', 'reply-all', 'forward'], phrase('Reply / reply all / forward')],
      one('reply-list'),
      one('forward-all'),
      one('dictate-reply'),
      [COMPOSING.send, phrase('Send')],
      [COMPOSING['send-done'], phrase('Send, and mark the conversation done')],
      [COMPOSING['send-later'], phrase('Send later')],
      [COMPOSING.remind, phrase('Remind me if nobody answers')],
      [COMPOSING.receipt, phrase('Ask for a read receipt / don’t')],
      [COMPOSING.sign, phrase('Send signed / unsigned')],
      [COMPOSING.encrypt, phrase('Send encrypted / unencrypted')],
      [COMPOSING.protect, phrase('Send password-protected / as it is')],
      [COMPOSING['pop-out'], phrase('Open the draft in its own window'), IN_APP],
    ],
  ],
  [
    phrase('Write'),
    [
      [`${EDITING.bold} / ${EDITING.italic} / ${EDITING.underline}`, phrase('Bold / italic / underline')],
      [`${EDITING.strike} / ${EDITING.code}`, phrase('Strikethrough / code')],
      [EDITING.link, phrase('Link'), { where: phrase('in a message') }],
      [`${EDITING.color} / ${EDITING.align}`, phrase('Text color / alignment')],
      [EDITING.heading, phrase('Heading')],
      [`${EDITING.bullets} / ${EDITING.numbers}`, phrase('Bullets / numbers')],
      [EDITING.quote, phrase('Quote')],
      [EDITING.table, phrase('Add a table / change the one you’re in')],
      ['Tab / ⇧Tab', phrase('In a table: next / previous cell')],
      [`${EDITING['row-above']} / ${EDITING['row-below']}`, phrase('In a table: add a row above / below')],
      [`${EDITING['column-left']} / ${EDITING['column-right']}`, phrase('In a table: add a column left / right')],
      [`${EDITING['row-remove']} / ${EDITING['column-remove']}`, phrase('In a table: remove the row / column')],
      [COMPOSING.attach, phrase('Attach files')],
      ['⌘V', phrase('Paste an image into the text')],
      [';', phrase('Snippet or template')],
      [':', phrase('Emoji by name')],
      [`${COMPOSING.find} / ${COMPOSING.replace}`, phrase('Find / find and replace')],
      [`${COMPOSING['find-next']} / ${COMPOSING['find-previous']}`, phrase('Next / previous match')],
      [COMPOSING.ai, phrase('Write with AI, once on; just after dictating, tidy up')],
      [`${COMPOSING.dictate} / ${COMPOSING['dictate-language']}`, phrase('Dictate: tap to start and stop, or hold; ⇧ for the other language')],
      [`${COMPOSING.cc} / ${COMPOSING.bcc}`, phrase('Go to Cc / Bcc')],
      ['↵ / Tab', phrase('In To, Cc or Bcc, take the suggestion and stay / go on to the next field')],
      ['← / ⌫', phrase('In To, Cc or Bcc with nothing typed, select the last recipient')],
      ['⌫ / ↵ / ⇧↵', phrase('On a recipient: remove / change the name / change the address')],
      ['⌥← / ⌥→', phrase('On a recipient: move it earlier / later')],
      ['⌥↑ / ⌥↓', phrase('On a recipient: move it to the field above / below')],
    ],
  ],
  [
    phrase('Calendar'),
    [
      [['calendar-back', 'calendar-ahead'], phrase('Back / ahead')],
      one('calendar-today'),
      one('go-date', ANYWHERE),
      [['calendar-next', 'calendar-previous'], phrase('Next / previous event'), { also: '↓ / ↑' }],
      [['calendar-open', 'calendar-close'], phrase('Open / close an event'), { also: '↵ / Esc' }],
      one('new-event', ANYWHERE),
      ...each('calendar-new', 'calendar-edit', 'calendar-duplicate', 'calendar-move', 'calendar-color', 'calendar-delete', 'calendar-menu'),
      [['calendar-yes', 'calendar-maybe', 'calendar-no'], phrase('Going: yes / maybe / no')],
      [['calendar-yes-quietly', 'calendar-maybe-quietly', 'calendar-no-quietly'], phrase('The same, without telling the organizer')],
      [['calendar-day', 'calendar-week', 'calendar-month', 'calendar-agenda'], phrase('Day / week / month / agenda')],
      [['calendar-taller', 'calendar-shorter'], phrase('Taller / shorter hours')],
      one('subscribe-calendar'),
    ],
  ],
  [
    phrase('Tasks'),
    [
      one('new-task', ANYWHERE),
      one('task'),
      one('task-new'),
      [['task-next', 'task-previous'], phrase('Next / previous task'), { also: '↓ / ↑' }],
      one('task-select'),
      [['task-select-next', 'task-select-previous'], phrase('Select the next / previous task too')],
      ...each('task-select-all', 'task-open', 'task-done', 'task-important', 'task-due', 'task-remind', 'task-repeat', 'task-list', 'task-mail', 'task-menu'),
      [['task-up', 'task-down'], phrase('Move a task up / down')],
      one('task-delete'),
      one('task-close', { also: 'Esc' }),
      ['Tab', phrase('Make it a step of the task above')],
      [['tasks-today', 'tasks-upcoming', 'tasks-anytime', 'tasks-starred', 'tasks-done', 'tasks-lists'], phrase('Today / upcoming / anytime / starred / done / all lists')],
    ],
  ],
  [
    phrase('People'),
    [
      one('new-contact', ANYWHERE),
      one('people-new'),
      [['people-next', 'people-previous'], phrase('Next / previous person'), { also: '↓ / ↑' }],
      one('people-open', { also: '↵' }),
      one('people-menu'),
      one('people-edit'),
      one('people-select'),
      [['people-select-next', 'people-select-previous'], phrase('Select the next / previous person too')],
      one('people-select-all'),
      one('people-group'),
      [['people-remove', 'people-rename'], phrase('In a group: remove from it / rename it')],
      one('people-vip'),
      one('people-order'),
      [['people-all', 'people-unanswered', 'people-saved', 'people-vips', 'people-birthdays', 'people-groups'], phrase('Everyone / unanswered / saved / VIPs / birthdays / next group')],
    ],
  ],
  [
    phrase('Go to'),
    [
      [['section-1', 'section-2', 'section-3', 'section-4', 'section-5'], phrase('The sections, in the rail’s order; with ⇧ each one’s views')],
      ...each('mail', 'calendar', 'tasks', 'inbox', 'go-starred', 'go-sent', 'go-drafts', 'go-snoozed', 'go-archive', 'go-all', 'go-spam', 'go-trash', 'contacts', 'feeds'),
    ],
  ],
  [
    phrase('Search for'),
    [
      ['from:anna', phrase('From, also to: cc: subject:')],
      ['from:vip', phrase('From your VIPs')],
      [phrase('"two words"'), phrase('Exactly that')],
      ['has:attachment', phrase('With files')],
      ['has:task', phrase('With a task not yet done')],
      ['is:unread', phrase('Also is:read, is:starred')],
      ['is:bulk', phrase('Newsletters, lists and mail machines send')],
      ['before:2026-10-01', phrase('Also after:, 1.10.2026')],
      ['older_than:2w', phrase('Also newer_than: 3d 6m 1y')],
      ['in:sent', phrase('Only there; in:anywhere for all')],
      ['-from:anna', phrase('Leaves those out')],
      ['anna OR ben', phrase('Either')],
    ],
    'typed',
  ],
]

const SHEET_SCROLLS: Record<string, Scroll> = { ArrowDown: 'scroll-down', ArrowUp: 'scroll-up', PageDown: 'page-down', PageUp: 'page-up' }

type KeySet = { ways: string[][]; between: string }

const or = () => t(' or ').trim()

const writtenKeys = (keys: string): KeySet => ({ ways: shown(t(keys)).split(' / ').map((key) => [key]), between: '/' })

const stepsOf = (key: string) => shown(key).split(' ')

function assignedKeys(keymap: Keymap, ids: string[], then?: true): KeySet {
  if (ids.length === 1) return { ways: (keymap[ids[0]] ?? []).map(stepsOf), between: or() }
  const firsts = ids.map((id) => keymap[id]?.[0])
  if (then) return { ways: firsts.every((key) => key !== undefined) ? [firsts.flatMap(stepsOf)] : [], between: '' }
  return { ways: firsts.filter((key) => key !== undefined).map(stepsOf), between: '/' }
}

function keysOf(keymap: Keymap, [ids, , more]: Line): KeySet[] {
  const own = typeof ids === 'string' ? writtenKeys(ids) : assignedKeys(keymap, ids, more?.then)
  if (!own.ways.length) return []
  return more?.also ? [own, writtenKeys(more.also)] : [own]
}

const isTurnedOff = ([ids]: Line, on: string[]) => typeof ids !== 'string' && ids.every((id) => !on.includes(byId.get(id)?.section ?? 'mail'))

function isGroupTurnedOff([, lines]: Group, on: string[]) {
  const assigned = lines.filter(([ids]) => typeof ids !== 'string')
  return assigned.length > 0 && assigned.every((line) => isTurnedOff(line, on))
}

function matches(query: string, keymap: Keymap, title: string, [ids, label, more]: Line, typed?: 'typed') {
  const text = [t(title), t(label), more?.where && t(more.where), typed && t(ids as string)].join(' ')
  const keys = typed ? [] : typeof ids === 'string' ? ids.split(' / ') : ids.flatMap((id) => keymap[id] ?? [])
  return findsShortcut(query, text, [...keys, ...(more?.also?.split(' / ') ?? [])])
}

function Caps({ sets }: { sets: KeySet[] }) {
  const gap = (text: string) => <span className="shortcuts-between"> {text} </span>
  return (
    <span className="shortcuts-caps">
      {sets.map(({ ways, between }, s) => (
        <Fragment key={s}>
          {s > 0 && gap(or())}
          {ways.map((steps, i) => (
            <Fragment key={i}>
              {i > 0 && gap(between)}
              {steps.map((step, j) => (
                <Fragment key={j}>
                  {j > 0 && gap(t('then'))}
                  <kbd>{step}</kbd>
                </Fragment>
              ))}
            </Fragment>
          ))}
        </Fragment>
      ))}
    </span>
  )
}

export function Shortcuts({ on, onClose, onChange }: { on: string[]; onClose: () => void; onChange?: () => void }) {
  const keymap = useContext(Keys)
  const [query, setQuery] = useState('')
  const columns = useRef<HTMLDivElement>(null)
  const listed = GROUPS.filter((group) => !isGroupTurnedOff(group, on))
    .map(([title, lines, typed]) => ({
      title,
      typed,
      lines: lines.flatMap((line) => {
        const keys = keysOf(keymap, line)
        return keys.length && !isTurnedOff(line, on) && matches(query, keymap, title, line, typed) ? [{ line, keys }] : []
      }),
    }))
    .filter((group) => group.lines.length)

  function scrollSheet(e: KeyboardEvent<HTMLInputElement>) {
    const sheet = columns.current
    const how = SHEET_SCROLLS[e.key]
    if (!sheet || !how) return
    e.preventDefault()
    scrollBox(sheet, how)
  }

  return (
    <Dialog className="sheet shortcuts" label={t('Keyboard shortcuts')} onClose={onClose}>
      <header className="shortcuts-head">
        <h2>{t('Keyboard shortcuts')}</h2>
        <SheetSearch query={query} onQuery={setQuery} label={t('Find a shortcut')} autoFocus onKeyDown={scrollSheet} />
        {onChange && (
          <button className="ghost change-keys" onClick={onChange}>
            {t('Change shortcuts')}
          </button>
        )}
      </header>
      <div className="shortcuts-columns" ref={columns}>
        {listed.map(({ title, typed, lines }) => (
          <section key={title}>
            <h3>{t(title)}</h3>
            {lines.map(({ line: [ids, label, more], keys }) => (
              <div key={`${label} ${more?.where ?? ''}`} className="shortcuts-line">
                <span className="shortcuts-what">
                  <span>{shown(t(label))}</span>
                  {more?.where && <span className="shortcuts-where">{t(more.where)}</span>}
                </span>
                {typed ? <code>{t(ids as string)}</code> : <Caps sets={keys} />}
              </div>
            ))}
          </section>
        ))}
        {!listed.length && <p className="shortcuts-none">{t('No shortcut matches.')}</p>}
      </div>
    </Dialog>
  )
}
