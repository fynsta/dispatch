import { Fragment, useContext, useRef, useState, type KeyboardEvent } from 'react'
import { t } from '../i18n'
import { byId, COMPOSING, EDITING, type Keymap } from '../../../server/keys.ts'
import { findsShortcut, Keys, shown } from '../keys'
import { Dialog } from './Dialog'
import { SheetSearch } from './SheetSearch'
import { SECTIONS } from '../app/sections'
import { phrase } from '../../../server/text/i18n.ts'

/** `then` when the IDs' keys are pressed one after the other; `also`, fixed keys that do the same; `where` it works. */
type More = { then?: true; also?: string; where?: string }

// A line of the sheet: [shortcut IDs from keys.ts, or fixed keys written out, label, more]. Texts are English; `t`
// translates.
type Line = [string[] | string, string, More?]

const READING: More = { where: phrase('reading') }
const IN_APP: More = { where: phrase('in the app') }
const ANYWHERE: More = { where: phrase('anywhere') }

/** The line of a shortcut that has no key until one is given, named as Settings → Shortcuts names it. */
const unkeyed = (id: string): Line => [[id], byId.get(id)!.label]

/** [title, lines, 'typed' when the "keys" are search words typed into the search field rather than keys]. */
export const GROUPS: [string, Line[], 'typed'?][] = [
  [
    phrase('Move around'),
    [
      [['next', 'previous'], phrase('Next / previous'), { also: '↓ / ↑' }],
      [['open'], phrase('Open'), { also: '↵' }],
      [['back'], phrase('Back to the list'), { also: 'Esc' }],
      ['Tab / ⇧Tab', phrase('Next / previous inbox')],
      [['split-1', 'split-2', 'split-3'], phrase('Tabs of a split inbox: Inbox, then each split')],
      [['open-out', 'fold-in'], phrase('Show / hide a conversation’s messages in the list')],
      [['select'], phrase('Select')],
      [['select-next', 'select-previous'], phrase('Select the next / previous too')],
      [['select-all'], phrase('Select all')],
      [['next-message', 'previous-message'], phrase('Next / previous message'), READING],
      [['page-down', 'page-up'], phrase('Page down / up'), READING],
      [['open-all'], phrase('Open or fold all'), READING],
      [['recipients'], phrase('Show all recipients'), READING],
      [['files'], phrase('Go to the attachments; then ← / → between them'), READING],
      [['find-in'], phrase('Find in the conversation; then ↵ / ⇧↵ next / previous'), READING],
      [['search'], phrase('Search')],
      [['palette'], phrase('Commands and folders')],
      [['ai'], phrase('Ask AI: about the conversation, or all your mail')],
      [['refresh'], phrase('Refresh')],
      [['shortcuts'], phrase('These shortcuts')],
      [['sidebar'], phrase('Show / hide the sidebar')],
      [['person-panel'], phrase('Show / hide the person panel'), READING],
      [['person-previous', 'person-next'], phrase('Previous / next person'), READING],
      [['person-into'], phrase('Into the person panel, and out')],
      [['day-panel'], phrase('Show / hide the day')],
      [['menu'], phrase('What to do with the conversation picked or read')],
      [['person-into', 'menu'], phrase('What to do with the person shown'), { then: true, ...READING }],
      unkeyed('person-menu'),
      [['settings'], phrase('Settings')],
      [['window-new'], phrase('New window'), IN_APP],
      [['window-open'], phrase('Open the conversation, the calendar, Tasks or People in a new window'), IN_APP],
      ['⌘+ / ⌘− / ⌘0', phrase('Larger / smaller / actual size'), IN_APP],
    ],
  ],
  [
    phrase('Act'),
    [
      [['done'], phrase('Done (archive)')],
      [['snooze'], phrase('Snooze')],
      [['delete'], phrase('Delete')],
      [['star'], phrase('Star')],
      [['read'], phrase('Mark read / unread')],
      [['mute'], phrase('Mute / unmute')],
      [['move'], phrase('Move to folder')],
      [['label'], phrase('Label (Gmail)')],
      [['spam'], phrase('Spam')],
      [['unsubscribe'], phrase('Unsubscribe')],
      [['undo'], phrase('Undo')],
      [['print'], phrase('Print'), READING],
      [['source'], phrase('Show original')],
      [['browser'], phrase('Open in the browser: a feed item’s page, or the page a message points to')],
      [['save-attachments'], phrase('Save all attachments')],
      ...['save-pdf', 'save-eml', 'save-mbox', 'import-mail', 'export-folder', 'filters', 'autoreply', 'new-folder'].map(unkeyed),
      [['save-search'], phrase('Save this search')],
      [['compose'], phrase('Compose')],
      [['compose-window'], phrase('Compose in its own window'), IN_APP],
      [['reply', 'reply-all', 'forward'], phrase('Reply / reply all / forward')],
      [['reply-list'], phrase('Reply to list')],
      [['forward-all'], phrase('Forward the whole conversation')],
      [['dictate-reply'], phrase('Reply by voice')],
      [COMPOSING.send, phrase('Send')],
      [COMPOSING['send-done'], phrase('Send, and mark the conversation Done')],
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
      [`${EDITING.bold} / ${EDITING.italic}`, phrase('Bold / italic')],
      [`${EDITING.strike} / ${EDITING.code}`, phrase('Strikethrough / code')],
      [EDITING.link, phrase('Link'), { where: phrase('in a message') }],
      [`${EDITING.bullets} / ${EDITING.numbers}`, phrase('Bullets / numbers')],
      [EDITING.quote, phrase('Quote')],
      ['⌘V', phrase('Paste an image into the text')],
      [';', phrase('Snippet or template')],
      [`${COMPOSING.find} / ${COMPOSING.replace}`, phrase('Find / find and replace')],
      [`${COMPOSING['find-next']} / ${COMPOSING['find-previous']}`, phrase('Next / previous match')],
      [COMPOSING.ai, phrase('Write with AI, once on; just after dictating, tidy up')],
      [`${COMPOSING.dictate} / ${COMPOSING['dictate-language']}`, phrase('Dictate: tap to start and stop, or hold; ⇧ for the other language')],
      ['Tab', phrase('In To, Cc or Bcc, take the suggestion and stay for the next')],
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
      [['calendar-today'], phrase('Today')],
      [['calendar-next', 'calendar-previous'], phrase('Next / previous event'), { also: '↓ / ↑' }],
      [['calendar-open', 'calendar-close'], phrase('Open / close an event'), { also: '↵ / Esc' }],
      [['new-event'], phrase('New event'), ANYWHERE],
      [['calendar-new'], phrase('New event')],
      [['calendar-edit'], phrase('Edit an event')],
      [['calendar-duplicate'], phrase('Duplicate an event')],
      [['calendar-move'], phrase('Move an event to another calendar')],
      [['calendar-delete'], phrase('Delete an event')],
      [['calendar-menu'], phrase('What to do with an event')],
      [['calendar-yes', 'calendar-maybe', 'calendar-no'], phrase('Going: yes / maybe / no')],
      [['calendar-yes-quietly', 'calendar-maybe-quietly', 'calendar-no-quietly'], phrase('The same, without telling the organizer')],
      [['calendar-day', 'calendar-week', 'calendar-month', 'calendar-agenda'], phrase('Day / week / month / agenda')],
      unkeyed('subscribe-calendar'),
    ],
  ],
  [
    phrase('Tasks'),
    [
      [['new-task'], phrase('New task'), ANYWHERE],
      [['task'], phrase('Task from a conversation')],
      [['task-new'], phrase('New task here')],
      [['task-next', 'task-previous'], phrase('Next / previous task'), { also: '↓ / ↑' }],
      [['task-select'], phrase('Select a task')],
      [['task-select-next', 'task-select-previous'], phrase('Select the next / previous task too')],
      [['task-select-all'], phrase('Select all tasks')],
      [['task-open'], phrase('Edit a task')],
      [['task-done'], phrase('Done / not done')],
      [['task-important'], phrase('Star a task')],
      [['task-due'], phrase('When it is due')],
      [['task-remind'], phrase('When to remind')],
      [['task-repeat'], phrase('How it repeats')],
      [['task-list'], phrase('Move to another list')],
      [['task-mail'], phrase('Open its conversation')],
      [['task-menu'], phrase('What to do with a task')],
      [['task-up', 'task-down'], phrase('Move a task up / down')],
      [['task-delete'], phrase('Delete a task')],
      [['task-close'], phrase('Close a task’s page'), { also: 'Esc' }],
      [['task-find'], phrase('Search tasks; ⌘↵ there searches all mail')],
      ['Tab', phrase('Make it a step of the task above')],
      [['tasks-today', 'tasks-upcoming', 'tasks-anytime', 'tasks-starred', 'tasks-done', 'tasks-lists'], phrase('Today / upcoming / anytime / starred / done / all lists')],
    ],
  ],
  [
    phrase('People'),
    [
      [['new-contact'], phrase('New contact'), ANYWHERE],
      [['people-new'], phrase('New contact here; with people picked, write to them all')],
      [['people-next', 'people-previous'], phrase('Next / previous person'), { also: '↓ / ↑' }],
      [['people-open'], phrase('All mail with them, or write to a group'), { also: '↵' }],
      [['people-menu'], phrase('What to do with a person')],
      [['people-edit'], phrase('Edit a saved contact')],
      [['people-select'], phrase('Select a person')],
      [['people-select-next', 'people-select-previous'], phrase('Select the next / previous person too')],
      [['people-select-all'], phrase('Select everyone listed')],
      [['people-group'], phrase('Add to a group; in a group, add people to it')],
      [['people-remove', 'people-rename'], phrase('In a group: take out / rename it')],
      [['people-order'], phrase('Recent or A–Z')],
      [['people-search'], phrase('Search people; ⌘↵ there searches all mail')],
      [['people-all', 'people-unanswered', 'people-saved', 'people-birthdays', 'people-groups'], phrase('Everyone / unanswered / saved / birthdays / next group')],
    ],
  ],
  [
    phrase('Go to'),
    [
      [['section-1', 'section-2', 'section-3', 'section-4', 'section-5'], phrase('The sections, in the rail’s order; with ⇧ each one’s views')],
      [['mail'], phrase('Mail')],
      [['calendar'], phrase('Calendar')],
      [['tasks'], phrase('Tasks')],
      [['inbox'], phrase('Inbox')],
      [['go-starred'], phrase('Starred')],
      [['go-sent'], phrase('Sent')],
      [['go-drafts'], phrase('Drafts')],
      [['go-snoozed'], phrase('Snoozed')],
      [['go-archive'], phrase('Done')],
      [['go-all'], phrase('All Mail')],
      [['go-spam'], phrase('Spam')],
      [['go-trash'], phrase('Trash')],
      [['contacts'], phrase('People')],
      [['feeds'], phrase('Feeds')],
    ],
  ],
  [
    phrase('Search for'),
    [
      ['from:anna', phrase('From, also to: cc: subject:')],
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

/** Key presses, one list per alternative way, with what goes `between` the ways. */
type KeySet = { ways: string[][]; between: string }

const written = (keys: string): KeySet => ({ ways: shown(t(keys)).split(' / ').map((key) => [key]), between: '/' })

/**
 * The keys of a line, empty when no shortcut has one. Several IDs show their first keys joined by "/" ("J / K"), or
 * one after the other for a `then` line ("⇧I then ."); a single ID shows all its keys joined by "or" ("# or ⌘⌫"); fixed
 * keys show as written. The `also` keys follow, after "or".
 */
function keysOf(keymap: Keymap, [ids, , more]: Line): KeySet[] {
  const steps = (key: string) => shown(key).split(' ')
  const firsts = typeof ids === 'string' ? [] : ids.map((id) => keymap[id]?.[0])
  const own: KeySet =
    typeof ids === 'string'
      ? written(ids)
      : ids.length === 1
        ? { ways: (keymap[ids[0]] ?? []).map(steps), between: t(' or ').trim() }
        : more?.then
          ? { ways: firsts.every((key) => key !== undefined) ? [firsts.flatMap(steps)] : [], between: '' }
          : { ways: firsts.filter((key) => key !== undefined).map(steps), between: '/' }
  if (!own.ways.length) return []
  return more?.also ? [own, written(more.also)] : [own]
}

const ofShortcuts = ([ids]: Line) => typeof ids !== 'string'
/** Whether a line is only for sections that are turned off: each of its shortcuts is for a section not `on`. */
const turnedOff = ([ids]: Line, on: string[]) => typeof ids !== 'string' && ids.every((id) => !on.includes(byId.get(id)?.section ?? 'mail'))

/** Whether the filter finds a line: by its group's title, what it does and where, what search takes, or its keys. */
function found(query: string, keymap: Keymap, title: string, [ids, label, more]: Line, typed?: 'typed') {
  const text = [t(title), t(label), more?.where && t(more.where), typed && t(ids as string)].join(' ')
  const keys = typed ? [] : typeof ids === 'string' ? ids.split(' / ') : ids.flatMap((id) => keymap[id] ?? [])
  return findsShortcut(query, text, [...keys, ...(more?.also?.split(' / ') ?? [])])
}

/** Renders keys as key caps: `between` the ways, "or" between the sets and "then" between the keys of a sequence. */
function Caps({ sets }: { sets: KeySet[] }) {
  const gap = (text: string) => <span className="shortcuts-between"> {text} </span>
  return (
    <span className="shortcuts-caps">
      {sets.map(({ ways, between }, s) => (
        <Fragment key={s}>
          {s > 0 && gap(t(' or ').trim())}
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

/** Cheat sheet of the current keys (customizable in Settings → Shortcuts), for the sections that are `on`. */
export function Shortcuts({ on = SECTIONS.map((s) => s.id), onClose, onChange }: { on?: string[]; onClose: () => void; onChange?: () => void }) {
  const keymap = useContext(Keys)
  const [query, setQuery] = useState('')
  const columns = useRef<HTMLDivElement>(null)
  // A group whose shortcuts are all for sections turned off goes, with the fixed keys it lists beside them.
  const listed = GROUPS.filter(([, lines]) => !lines.some(ofShortcuts) || lines.some((line) => ofShortcuts(line) && !turnedOff(line, on)))
    .map(([title, lines, typed]) => ({
      title,
      typed,
      lines: lines.flatMap((line) => {
        const keys = keysOf(keymap, line)
        return keys.length && !turnedOff(line, on) && found(query, keymap, title, line, typed) ? [{ line, keys }] : []
      }),
    }))
    .filter((group) => group.lines.length)

  // The field keeps the focus, so it scrolls the sheet as the sheet itself would.
  function scroll(e: KeyboardEvent<HTMLInputElement>) {
    const sheet = columns.current
    const by = sheet && { ArrowDown: 40, ArrowUp: -40, PageDown: sheet.clientHeight, PageUp: -sheet.clientHeight }[e.key]
    if (!by) return
    e.preventDefault()
    sheet.scrollBy({ top: by })
  }

  return (
    <Dialog className="sheet shortcuts" label={t('Keyboard shortcuts')} onClose={onClose}>
      <header className="shortcuts-head">
        <h2>{t('Keyboard shortcuts')}</h2>
        <SheetSearch query={query} onQuery={setQuery} label={t('Find a shortcut')} autoFocus onKeyDown={scroll} />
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
