import type { AccountChanges } from '../settings/AccountSettings'
import { SaveContactAccess } from '../people/SaveContact'
import { NewContactSheet } from '../people/NewContact'
import { Accounts } from '../settings/Accounts'
import { About } from '../settings/About'
import { t, tn } from '../i18n'
import { CalendarSettings, SubscribeCalendar } from '../calendar/Calendars'
import { AddressBookSettings } from '../people/AddressBooks'
import { Availability } from '../calendar/Availability'
import type { Account, Draft, Folder, Identity, Saved, Settings } from '../api'
import { Composer } from '../compose/Composer'
import { SearchSettings } from '../settings/SearchSettings'
import { SplitSheet } from '../mail/Splits'
import { FeedSettings } from '../settings/Feeds'
import { AiSettings, AskMail, OFF, type Found } from '../settings/Ai'
import { IdentitySettings } from '../settings/Identities'
import { AutoReplySheet, FiltersSheet, NewFilterSheet } from '../settings/Mailbox'
import { Confirm } from '../components/Confirm'
import { Palette, type Command } from '../components/Palette'
import { AdvancedSettings, AppearanceSettings, GeneralSettings, NotificationSettings, SettingsWindow, ViewSettings, type Section } from '../settings/Settings'
import { ServerSettings } from '../settings/ServerSettings'
import { BookingSettings } from '../calendar/BookingSettings'
import { ShortcutSettings } from '../settings/KeySettings'
import { Shortcuts } from '../components/Shortcuts'
import { ContextMenu } from '../components/ContextMenu'
import { Source } from '../mail/Source'
import { Subscribe } from '../mail/Subscribe'
import { MAIL_ACCEPT } from '../mail/mailfiles'
import { shown } from '../keys'
import { mac } from '../platform'
import type { Thread } from '../mail/threads'
import { Tooltip } from '../components/Tooltip'
import { Tour } from '../components/Tour'
import { When } from '../components/When'
import { WritingSettings } from '../settings/Writing'
import { TaskListSettings } from '../tasks/TaskLists'
import { feedActions } from './feeds'
import { ClearTrash, folderActions } from './folders'
import type { Desktop, Overlay } from './shared'
import { aiTour, peopleTour, planningTour, searchTour, triageTour, windowTour, writingTour, yoursTour, type Live } from './tours'
import { useBooking } from './useBooking'
import { useCalendar } from './useCalendar'
import { useCompose } from './useCompose'
import { useMailFiles } from './useMailFiles'
import { useMailList } from './useMailList'
import { usePeople } from './usePeople'
import { useSearches } from './useSearches'
import { useTasks } from './useTasks'
import { useTriage } from './useTriage'
import type * as React from 'react'
import type { Appearance } from '../mail/appearance'
import type { Bodies } from '../mail/bodies'
import type { TourName } from '../components/Tour'

/** Over the window: the tours, the palette and the sheets, the composer, a dropped file, the toast and menus. */
export function appOverlays(scope: AppOverlaysScope) {
  const {
    touring, setTouring, openSettings, kb, settings, calendarOn, tasksOn, tourLive, peopleOn, pane, saveSettings,
    folderOps, desktop, makeDefaultMailApp, overlay, commands, setOverlay, feedOps, tasks, confirmed, move, people,
    calendar, bookable, accounts, booking, notify, accountsOf, reply, folders, inboxView, makeSplit, searches,
    openFound, openAtLogin, updateDispatch, appearance, saveAccount, refreshAccounts, templates, saveWriting,
    setTemplates, setSettings, identities, saveIdentities, refreshFolders, refreshUnread, inFeeds, load, whereOf,
    saveSearches, filterIn, splitsShown, bodies, refreshTemplates, filesOver, importFolder, importInput,
    importFiles, composing, saveTemplate, closed, send, isFeed, isDoneless, sendAndDone, sendLater, closeComposer,
    openWindow, bccRequest, setExposed, toast, setToast, undoLast, rowMenu, closeRowMenu
  } = scope
  return (
    <>
      {touring && (
        <Tour
          key={touring}
          steps={(() => {
            // A step's button that opens Settings or a sheet ends the tour, which would wait behind it.
            const leaving = (go: () => void) => () => (setTouring(null), go())
            const setUpAi = leaving(() => openSettings('ai'))
            switch (touring) {
              case 'ai':
                return aiTour({ kb, aiReady: settings.ai?.ready === true, setUp: setUpAi })
              case 'triage':
                return triageTour({ kb })
              case 'writing':
                return writingTour({ kb })
              // Setting up what a tour needs to show, a calendar or an address book, keeps the tour, which waits for it.
              case 'planning':
                return planningTour({ kb, calendar: calendarOn, tasks: tasksOn, live: tourLive, addCalendar: () => openSettings('calendars'), reminders: leaving(() => openSettings('tasks')) })
              case 'search':
                return searchTour({ kb, aiReady: settings.ai?.ready === true, live: tourLive, setUpAi, searches: leaving(() => openSettings('searches')) })
              case 'people':
                return peopleTour({ kb, people: peopleOn, live: tourLive, addressBooks: () => openSettings('address-books') })
              case 'yours':
                return yoursTour({
                  kb,
                  beside: pane !== 'off',
                  toggleBeside: () => saveSettings({ appearance: { ...settings.appearance, readingPane: pane === 'off' ? 'right' : 'off' } }),
                  newFolder: () => folderOps.newFolder(),
                  settings: (section) => leaving(() => openSettings(section))(),
                })
              default:
                return windowTour({ kb, makeDefault: desktop.mailApp === 'other' ? makeDefaultMailApp : undefined })
            }
          })()}
          onClose={() => setTouring(null)}
        />
      )}
      {overlay?.name === 'palette' && (
        // A command that opens another palette, such as a list of folders, starts it afresh, not with what was typed for the first.
        <Palette
          key={overlay.placeholder ?? ''}
          commands={overlay.commands ?? commands}
          initial={overlay.text}
          placeholder={overlay.placeholder}
          typed={overlay.typed}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.name === 'when' && <When title={overlay.title} choices={overlay.choices} onPick={overlay.onPick} onClose={() => setOverlay(null)} />}
      {overlay?.name === 'shortcuts' && <Shortcuts onClose={() => setOverlay(null)} onChange={() => openSettings('shortcuts')} />}
      {overlay?.name === 'about' && <About onClose={() => setOverlay(null)} />}
      {overlay?.name === 'source' && <Source summary={overlay.summary} onClose={() => setOverlay(null)} />}
      {overlay?.name === 'subscribe' && <Subscribe onDone={feedOps.followed} onClose={() => setOverlay(null)} />}
      {overlay?.name === 'delete-folder' && folderOps.deleteFolderDialog(overlay, () => setOverlay(null))}
      {overlay?.name === 'delete-task-list' && tasks.deleteListDialog(overlay.list, () => setOverlay(null))}
      {overlay?.name === 'delete-for-good' && (
        <Confirm
          title={tn(overlay.messages, 'Delete {n} message for good?', 'Delete {n} messages for good?')}
          detail={tn(overlay.messages, 'It is in Trash already, so it goes for good. This can’t be undone.', 'They are in Trash already, so they go for good. This can’t be undone.')}
          confirm={t('Delete for good')}
          cancel={t('Keep')}
          danger
          onConfirm={() => (confirmed(overlay.threads), move(overlay.threads, 'trash', tn(overlay.messages, 'Deleted {n} message for good', 'Deleted {n} messages for good')))}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.name === 'confirm-bulk' && (
        <Confirm
          title={overlay.title}
          detail=""
          confirm={overlay.confirm}
          cancel={t('Cancel')}
          onConfirm={overlay.run}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.name === 'clear-trash' && <ClearTrash trashes={overlay.trashes} onConfirm={() => folderOps.confirmClearTrash(overlay.trashes)} onClose={() => setOverlay(null)} />}
      {overlay?.name === 'save-contact' && (
        <SaveContactAccess
          account={overlay.account}
          name={overlay.person.name || overlay.person.address!}
          error={overlay.error}
          onAllowed={() => (setOverlay(null), people.saveToContacts(overlay.person, overlay.account, overlay.organization))}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.name === 'new-contact' && (
        <NewContactSheet places={people.contactPlaces()} start={overlay.start} onSave={people.saveNewContact} onManage={() => openSettings('address-books')} onClose={() => setOverlay(null)} />
      )}
      {calendar.dialogs.element}
      {tasks.dialogs.element}
      {overlay?.name === 'booking-link' && bookable && (
        <Availability
          copying
          to={[]}
          accountId={accounts[0]?.id ?? ''}
          ownLink={bookable.personal.open ? bookable.url : null}
          onCopyOwn={() => (setOverlay(null), booking.copyBookingLink())}
          onInsert={(text) => {
            setOverlay(null)
            navigator.clipboard
              .writeText(text)
              .then(() => notify(t('Copied a booking link')))
              .catch((e) => notify(e.message))
          }}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.name === 'subscribe-calendar' && <SubscribeCalendar onDone={(c) => (calendar.refreshCalendars(), notify(t('Subscribed to {feed}', { feed: c.name })))} onClose={() => openSettings('calendars')} />}
      {overlay?.name === 'autoreply' && (
        <AutoReplySheet
          accounts={accountsOf(overlay.accountIds)}
          all={accounts}
          onSaved={(reply, count) =>
            notify(
              count > 1
                ? reply.enabled
                  ? t('Auto-reply on for {n} accounts', { n: count })
                  : t('Auto-reply off for {n} accounts', { n: count })
                : reply.enabled
                  ? t('Auto-reply on')
                  : t('Auto-reply off'),
            )
          }
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.name === 'filters' && (
        <FiltersSheet
          accounts={overlay.accountIds ? accountsOf(overlay.accountIds) : accounts}
          folders={folders}
          onNew={(a) => setOverlay({ name: 'new-filter', accountIds: [a.id] })}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.name === 'split' && <SplitSheet inbox={inboxView} query={overlay.query} onSplit={makeSplit} onClose={() => setOverlay(null)} />}
      {overlay?.name === 'new-filter' && (
        <NewFilterSheet
          accounts={accountsOf(overlay.accountIds)}
          all={accounts}
          folders={folders}
          searches={searches}
          query={overlay.query}
          onSaved={(count) => notify(count > 1 ? t('Filter added to {n} accounts', { n: count }) : t('Filter added'))}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.name === 'ask' && <AskMail onOpen={openFound} onClose={() => setOverlay(null)} voice={settings.voice} />}
      {overlay?.name === 'settings' && (
        <SettingsWindow section={overlay.section} hidden={bookable ? [] : ['booking']} onSection={(section) => openSettings(section)} onClose={() => (setOverlay(null), booking.refreshBooking())}>
          {overlay.section === 'general' && (
            <GeneralSettings settings={settings} mailApp={desktop.mailApp} login={desktop.login} updates={desktop.updates ?? null} keyring={desktop.keyring} spotlight={desktop.spotlight} onMakeDefault={makeDefaultMailApp} onLogin={openAtLogin} onUpdates={updateDispatch} onSave={saveSettings} />
          )}
          {overlay.section === 'notifications' && <NotificationSettings settings={settings} accounts={accounts} onSave={saveSettings} />}
          {overlay.section === 'appearance' && <AppearanceSettings appearance={settings.appearance ?? {}} single={accounts.length < 2} onChange={(appearance) => saveSettings({ appearance })} />}
          {overlay.section === 'shortcuts' && <ShortcutSettings keys={settings.keys} onSave={(keys) => saveSettings({ keys })} />}
          {overlay.section === 'accounts' && (
            <Accounts
              accounts={accounts}
              start={overlay.start}
              signatures={settings.signatures ?? {}}
              onMailbox={(accountId, sheet) => setOverlay(sheet === 'autoreply' ? { name: 'autoreply', accountIds: [accountId] } : { name: 'filters', accountIds: [accountId] })}
              onSave={saveAccount}
              onChanged={refreshAccounts}
            />
          )}
          {overlay.section === 'calendars' && (
            <CalendarSettings accounts={accounts} onSubscribe={() => setOverlay({ name: 'subscribe-calendar' })} onChanged={() => (calendar.refreshCalendars(), refreshAccounts())} />
          )}
          {overlay.section === 'address-books' && <AddressBookSettings accounts={accounts} onChanged={people.addressBooksChanged} />}
          {overlay.section === 'tasks' && <TaskListSettings accounts={accounts} onChanged={() => (tasks.refreshTasks(), refreshAccounts())} onManageCalendars={() => openSettings('calendars')} />}
          {overlay.section === 'writing' && (
            <WritingSettings
              accounts={accounts}
              settings={settings}
              templates={templates}
              onSave={saveWriting}
              onSpellcheck={(spellcheck) => saveSettings({ spellcheck })}
              onTemplates={setTemplates}
              onVoice={(voice) => setSettings((s) => ({ ...s, voice }))}
            />
          )}
          {overlay.section === 'identities' && <IdentitySettings accounts={accounts} identities={identities} settings={settings} onSave={saveIdentities} />}
          {overlay.section === 'views' && (
            <ViewSettings
              settings={settings}
              onSave={saveSettings}
              onManageCalendars={() => openSettings('calendars')}
              onManageAddressBooks={() => openSettings('address-books')}
              onUnblock={(address) => people.unblockPerson(address)}
            />
          )}
          {overlay.section === 'feeds' && (
            <FeedSettings
              on={settings.feeds === true}
              onTurn={feedOps.turnFeeds}
              behind={settings.feedsBehind === true}
              browser={desktop.browser ?? null}
              order={settings.feedOrder ?? 'newest'}
              onOrder={(feedOrder) => saveSettings({ feedOrder })}
              click={settings.feedClick ?? 'read'}
              onClick={(feedClick) => saveSettings({ feedClick })}
              // Only macOS opens a page without bringing the browser forward.
              onBehind={desktop.open && mac ? (feedsBehind) => saveSettings({ feedsBehind }) : undefined}
              onSubscribe={() => setOverlay({ name: 'subscribe' })}
              onChanged={() => (refreshFolders().catch(() => {}), refreshUnread(), inFeeds && load('merge'))}
            />
          )}
          {overlay.section === 'searches' && (
            <SearchSettings
              searches={searches}
              whereOf={whereOf}
              onSave={saveSearches}
              onFilter={(s) => filterIn(s)}
              splitsShown={splitsShown}
              onSplitsShown={(shown) => saveSettings({ splitsShown: shown })}
            />
          )}
          {overlay.section === 'advanced' && (
            <AdvancedSettings
              settings={settings}
              accounts={accounts}
              onSave={saveSettings}
              // Signed and encrypted mail reads otherwise with a certificate, or without.
              onCertificate={() => (bodies.forgetSecured(), refreshAccounts())}
              onImported={(shown) => (setSettings(shown), refreshAccounts(), refreshTemplates())}
            />
          )}
          {overlay.section === 'booking' && <BookingSettings onCopy={booking.copyBookingLink} />}
          {overlay.section === 'server' && <ServerSettings />}
          {overlay.section === 'ai' && <AiSettings state={settings.ai ?? OFF} accounts={accounts} onChange={(ai) => setSettings((s) => ({ ...s, ai }))} onTour={settings.toursTaken?.includes('ai') ? undefined : () => (setOverlay(null), setTouring('ai'))} />}
        </SettingsWindow>
      )}
      {filesOver && (
        <div className="files-over" aria-hidden>
          {filesOver === 'import' ? t('Drop to import into {folder}', { folder: importFolder()?.name ?? '' }) : t('Drop to write a message with them')}
        </div>
      )}
      <input
        ref={importInput}
        type="file"
        multiple
        hidden
        accept={MAIL_ACCEPT}
        aria-label={t('Mail to import')}
        onChange={(e) => {
          importFiles([...(e.target.files ?? [])])
          e.target.value = ''
        }}
      />
      {composing && (
        <Composer
          key={composing.draft.kept}
          draft={composing.draft}
          attaching={composing.attaching}
          error={composing.error}
          accounts={accounts}
          identities={identities}
          signatures={settings.signatures ?? {}}
          snippets={settings.snippets ?? []}
          ai={settings.ai?.ready === true}
          voice={settings.voice}
          listen={composing.listen}
          onVoice={(voice) => setSettings((s) => ({ ...s, voice }))}
          onVoiceSettings={() => openSettings('writing')}
          spellcheck={settings.spellcheck !== false}
          templates={templates}
          onSaveTemplate={saveTemplate}
          onSend={(draft, saved) => (closed(), send(draft, undefined, saved))}
          onSendAndDone={composing.thread && !isFeed(composing.thread) && !isDoneless(composing.thread) ? (draft, saved) => sendAndDone(draft, saved, composing.thread!) : undefined}
          onSendLater={(draft, at, saved) => (closed(), sendLater(draft, at, undefined, saved))}
          onClose={closeComposer}
          onPopOut={desktop.windows ? (draft) => (closed(), openWindow(draft)) : undefined}
          bookingLink={bookable?.personal.open ? bookable.url : null}
          shareRequest={booking.shareRequest}
          bccRequest={bccRequest}
          onExposed={setExposed}
        />
      )}
      {toast && (
        <div className="toast" role="status">
          {toast.text}
          {toast.undo && (
            <button onClick={() => (setToast(null), undoLast())}>
              {t('Undo')} {kb('undo')}
            </button>
          )}
        </div>
      )}
      {rowMenu && <ContextMenu x={rowMenu.x} y={rowMenu.y} items={rowMenu.items} withKeys onClose={closeRowMenu} />}
      {people.personMenu && <ContextMenu x={people.personMenu.x} y={people.personMenu.y} items={people.personCommands(people.personMenu.person, true)} onClose={people.closePersonMenu} />}
      <Tooltip />
    </>
  )
}

export type AppOverlaysScope = {
  touring: TourName | null
  setTouring: React.Dispatch<React.SetStateAction<"ai" | "people" | "planning" | "search" | "triage" | "window" | "writing" | "yours" | null>>
  openSettings: (section: Section, start?: Extract<Overlay, { name: 'settings'; }>['start']) => void
  kb: (id: string) => "" | React.JSX.Element
  settings: Settings
  calendarOn: ReturnType<typeof useCalendar>['calendarOn']
  tasksOn: ReturnType<typeof useTasks>['tasksOn']
  tourLive: Live
  peopleOn: boolean
  pane: "below" | "off" | "right"
  saveSettings: (changes: Partial<Settings>) => void
  folderOps: ReturnType<typeof folderActions>
  desktop: Desktop
  makeDefaultMailApp: () => Promise<void>
  overlay: Overlay
  commands: Command[]
  setOverlay: React.Dispatch<React.SetStateAction<Overlay>>
  feedOps: ReturnType<typeof feedActions>
  tasks: ReturnType<typeof useTasks>
  confirmed: ReturnType<typeof useTriage>['confirmed']
  move: ReturnType<typeof useTriage>['move']
  people: ReturnType<typeof usePeople>
  calendar: ReturnType<typeof useCalendar>
  bookable: ReturnType<typeof useBooking>['bookable']
  accounts: Account[]
  booking: ReturnType<typeof useBooking>
  notify: (text: string, undo?: boolean, duration?: number) => void
  accountsOf: (ids: string[]) => Account[]
  reply: ReturnType<typeof useCompose>['reply']
  folders: Record<string, Folder[]>
  inboxView: ReturnType<typeof useSearches>['inboxView']
  makeSplit: ReturnType<typeof useSearches>['makeSplit']
  searches: ReturnType<typeof useSearches>['searches']
  openFound: (found: Found) => void
  openAtLogin: (on: boolean) => Promise<void>
  updateDispatch: (action: 'check' | 'install') => Promise<void>
  appearance: Appearance
  saveAccount: (id: string, { account, signature }: AccountChanges) => Promise<void>
  refreshAccounts: () => Promise<void>
  templates: ReturnType<typeof useCompose>['templates']
  saveWriting: (changes: Pick<Settings, 'signatures' | 'snippets'>) => void
  setTemplates: ReturnType<typeof useCompose>['setTemplates']
  setSettings: React.Dispatch<React.SetStateAction<Settings>>
  identities: Record<string, Identity[]>
  saveIdentities: (changes: Pick<Settings, 'identities' | 'signatures'>) => void
  refreshFolders: () => Promise<{ [k: string]: Folder[]; }>
  refreshUnread: () => void
  inFeeds: boolean
  load: ReturnType<typeof useMailList>['load']
  whereOf: ReturnType<typeof useSearches>['whereOf']
  saveSearches: ReturnType<typeof useSearches>['saveSearches']
  filterIn: ReturnType<typeof useSearches>['filterIn']
  splitsShown: ReturnType<typeof useSearches>['splitsShown']
  bodies: Bodies
  refreshTemplates: ReturnType<typeof useCompose>['refreshTemplates']
  filesOver: "compose" | "import" | null
  importFolder: ReturnType<typeof useMailFiles>['importFolder']
  importInput: ReturnType<typeof useMailFiles>['importInput']
  importFiles: ReturnType<typeof useMailFiles>['importFiles']
  composing: ReturnType<typeof useCompose>['composing']
  saveTemplate: ReturnType<typeof useCompose>['saveTemplate']
  closed: ReturnType<typeof useCompose>['closed']
  send: ReturnType<typeof useCompose>['send']
  isFeed: (t: Thread) => boolean
  isDoneless: ReturnType<typeof useTriage>['isDoneless']
  sendAndDone: (draft: Draft, saved: Promise<Saved | undefined>, thread: Thread) => void
  sendLater: ReturnType<typeof useCompose>['sendLater']
  closeComposer: ReturnType<typeof useCompose>['closeComposer']
  openWindow: ReturnType<typeof useCompose>['openWindow']
  bccRequest: number
  setExposed: React.Dispatch<React.SetStateAction<boolean>>
  toast: { text: string; undo?: boolean; } | null
  setToast: React.Dispatch<React.SetStateAction<{ text: string; undo?: boolean; } | null>>
  undoLast: () => Promise<void>
  rowMenu: ReturnType<typeof useTriage>['rowMenu']
  closeRowMenu: ReturnType<typeof useTriage>['closeRowMenu']
}
