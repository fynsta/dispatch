import { SaveContactAccess } from '../people/SaveContact'
import { NewContactSheet } from '../people/NewContact'
import { DuplicateContacts } from '../people/DuplicateContacts'
import { Accounts } from '../settings/Accounts'
import { About } from '../settings/About'
import { t, tn } from '../i18n'
import { CalendarSettings, SubscribeCalendar } from '../calendar/Calendars'
import { AddressBookSettings, Blocked } from '../people/AddressBooks'
import { Availability } from '../calendar/Availability'
import { Composer } from '../compose/Composer'
import { SearchSettings } from '../settings/SearchSettings'
import { SplitSheet } from '../mail/Splits'
import { FeedSettings } from '../settings/Feeds'
import { AiSettings, OFF } from '../settings/Ai'
import { AskMail } from '../ai/AskMail'
import { IdentitySettings } from '../settings/Identities'
import { AutoReplySheet, FiltersSheet, NewFilterSheet } from '../settings/Mailbox'
import { Confirm } from '../components/Confirm'
import { Palette, type Command } from '../components/Palette'
import { SectionHeading, SettingsWindow } from '../settings/Settings'
import { AdvancedSettings } from '../settings/Advanced'
import { AppearanceSettings } from '../settings/Appearance'
import { GeneralSettings } from '../settings/General'
import { NotificationSettings } from '../settings/Notifications'
import { ReadingSettings } from '../settings/Reading'
import { ServerSettings } from '../settings/ServerSettings'
import { ExtensionSettings } from '../settings/Extensions'
import { ExtensionDialog } from '../extensions/ExtensionDialogs'
import { BookingSettings } from '../calendar/BookingSettings'
import { ShortcutSettings } from '../settings/KeySettings'
import { Shortcuts } from '../components/Shortcuts'
import { ContextMenu } from '../components/ContextMenu'
import { Source } from '../mail/Source'
import { FileViewer } from '../mail/FileViewer'
import { Subscribe } from '../mail/Subscribe'
import { MAIL_ACCEPT } from '../mail/mailfiles'
import { mac } from '../platform'
import { Tooltip } from '../components/Tooltip'
import { Tour } from '../components/Tour'
import { When } from '../components/When'
import { WritingSettings } from '../settings/Writing'
import { TaskListSettings } from '../tasks/TaskLists'
import { ClearTrash, DeleteFolder } from '../mail/FolderDialogs'
import { DeleteTaskList } from '../tasks/DeleteTaskList'
import { listName } from '../tasks/tasks'
import { aiTour, peopleTour, planningTour, searchTour, triageTour, windowTour, writingTour, yoursTour } from './tours'
import type { AppScope } from './scope'
import { ToastLine } from './toast'
import { useKeyHints } from './keyHints'
import { toClipboard } from '../clipboard'
import { sectionOn } from '../../../server/sections.ts'

/** Everything drawn over the window: tours, palette, sheets, settings, composer, drop hint, toast and menus. */
export function AppOverlays(scope: AppOverlaysScope) {
  const hintKey = useKeyHints()
  return (
    <>
      {tourOverlay(scope)}
      {sheetOverlays(scope)}
      {settingsOverlay(scope)}
      {writingOverlays(scope)}
      {scope.extensions.asked && <ExtensionDialog asked={scope.extensions.asked} onClose={scope.extensions.closeAsked} />}
      <Tooltip onClicked={hintKey} />
    </>
  )
}

/** The running tour, if any. */
function tourOverlay(scope: AppOverlaysScope) {
  const { folderOps, calendar, tasks } = scope
  const { settings, desktop, saveSettings } = scope.data
  const { openSettings } = scope.screen
  const { makeDefaultMailApp } = scope.settingsOps
  const { touring, setTouring, live: tourLive } = scope.tour
  const { kb, peopleOn, pane } = scope
  const { calendarOn } = calendar
  const { tasksOn } = tasks
  return (
    <>
      {touring && (
        <Tour
          key={touring}
          steps={(() => {
            // A step button that opens Settings or a sheet ends the tour, which would otherwise wait behind it.
            const leaving = (go: () => void) => () => (setTouring(null), go())
            const setUpAi = leaving(() => openSettings('ai'))
            switch (touring) {
              case 'ai':
                return aiTour({ kb, aiReady: settings.ai?.ready === true, setUp: setUpAi })
              case 'triage':
                return triageTour({ kb })
              case 'writing':
                return writingTour({ kb })
              // Setting up what the tour needs to show (a calendar, an address book) keeps the tour running; it waits for it.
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
    </>
  )
}

/** The palette and the dialogs and sheets that ask or tell one thing. */
function sheetOverlays(scope: AppOverlaysScope) {
  const { folderOps, feedOps, tasks, people, calendar, booking, commands } = scope
  const { confirmed, move } = scope.triage
  const { inboxView, makeSplit, searches } = scope.saved
  const { settings, folders, notify } = scope.data
  const { overlay, setOverlay, openSettings } = scope.screen
  const { openFound } = scope.nav
  const { bookable } = booking
  const { accounts, accountsOf, sections } = scope
  return (
    <>
      {overlay?.name === 'palette' && (
        // Keyed by placeholder so a command that opens another palette (e.g. a folder list) starts fresh, without the previous text.
        <Palette
          key={overlay.placeholder ?? ''}
          commands={overlay.commands ?? commands()}
          initial={overlay.text}
          placeholder={overlay.placeholder}
          typed={overlay.typed}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.name === 'when' && <When title={overlay.title} choices={overlay.choices} onPick={overlay.onPick} onClose={() => setOverlay(null)} />}
      {overlay?.name === 'shortcuts' && <Shortcuts on={sections.map((s) => s.id)} onClose={() => setOverlay(null)} onChange={() => openSettings('shortcuts')} />}
      {overlay?.name === 'about' && <About onClose={() => setOverlay(null)} />}
      {overlay?.name === 'source' && <Source summary={overlay.summary} onClose={() => setOverlay(null)} />}
      {overlay?.name === 'file' && <FileViewer summary={overlay.summary} files={overlay.files} at={overlay.at} onClose={() => setOverlay(null)} />}
      {overlay?.name === 'subscribe' && <Subscribe onDone={feedOps.followed} onClose={() => setOverlay(null)} />}
      {overlay?.name === 'delete-folder' && (
        <DeleteFolder {...overlay} onConfirm={() => folderOps.confirmDeleteFolder(overlay.account, overlay.folder)} onClose={() => setOverlay(null)} />
      )}
      {overlay?.name === 'delete-task-list' && (
        <DeleteTaskList name={listName(overlay.list, accounts)} tasks={tasks.tasksIn(overlay.list)} onConfirm={() => tasks.confirmDeleteTaskList(overlay.list)} onClose={() => setOverlay(null)} />
      )}
      {overlay?.name === 'delete-for-good' && (
        <Confirm
          title={tn(overlay.messages, 'Delete {n} message for good?', 'Delete {n} messages for good?')}
          detail={
            overlay.from === 'spam'
              ? t('Mail deleted in Spam goes for good. This can’t be undone.')
              : tn(overlay.messages, 'It is in Trash already, so it goes for good. This can’t be undone.', 'They are in Trash already, so they go for good. This can’t be undone.')
          }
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
          title={overlay.title}
          error={overlay.error}
          onAllowed={() => (setOverlay(null), overlay.retry())}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.name === 'new-contact' && (
        <NewContactSheet places={people.contactPlaces()} start={overlay.start} onSave={people.saveNewContact} onManage={() => openSettings('address-books')} onClose={() => setOverlay(null)} />
      )}
      {overlay?.name === 'duplicates' && <DuplicateContacts accounts={accounts} version={people.peopleVersion} onMerged={people.merged} onClose={() => setOverlay(null)} />}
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
            void toClipboard(text).then((copied) => copied && notify(t('Copied a booking link')))
          }}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.name === 'subscribe-calendar' && <SubscribeCalendar onDone={(c) => (calendar.refreshCalendars(), notify(t('Subscribed to {feed}', { feed: c.name })))} onClose={() => (overlay.fromSettings ? openSettings('calendars') : setOverlay(null))} />}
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
    </>
  )
}

/** The Settings window and its sections. */
function settingsOverlay(scope: AppOverlaysScope) {
  const { tasks, people, calendar, booking } = scope
  const { templates, refreshTemplates, setTemplates } = scope.composer
  const { searches, whereOf, saveSearches, filterIn, splitsShown } = scope.saved
  const { settings, desktop, setSettings, saveSettings, identities, bodies, refreshAccounts, refreshFolders, refreshUnread } = scope.data
  const { overlay, setOverlay, openSettings } = scope.screen
  const { openAtLogin, updateDispatch, makeDefaultMailApp, saveIdentities, saveAccount, turnSection } = scope.settingsOps
  const { load } = scope.list
  const { bookable } = booking
  const { accounts, inFeeds } = scope
  const { setTouring } = scope.tour
  return (
    <>
      {overlay?.name === 'settings' && (
        <SettingsWindow section={overlay.section} settings={settings} hidden={bookable ? [] : ['booking']} onSection={(section) => openSettings(section)} onClose={() => (setOverlay(null), booking.refreshBooking())}>
          {overlay.section === 'general' && (
            <GeneralSettings settings={settings} mailApp={desktop.mailApp} login={desktop.login} updates={desktop.updates ?? null} keyring={desktop.keyring} spotlight={desktop.spotlight} menuBar={desktop.menuBar} onMakeDefault={makeDefaultMailApp} onLogin={openAtLogin} onUpdates={updateDispatch} onSave={saveSettings} />
          )}
          {overlay.section === 'reading' && <ReadingSettings settings={settings} onSave={saveSettings} />}
          {overlay.section === 'notifications' && <NotificationSettings settings={settings} accounts={accounts} onSave={saveSettings} />}
          {overlay.section === 'appearance' && <AppearanceSettings appearance={settings.appearance ?? {}} single={accounts.length < 2} onChange={(appearance) => saveSettings({ appearance })} />}
          {overlay.section === 'shortcuts' && <ShortcutSettings keys={settings.keys} extensions={scope.extensions.commands} onSave={(keys) => saveSettings({ keys })} />}
          {overlay.section === 'accounts' && (
            <Accounts
              accounts={accounts}
              start={overlay.start?.name === 'export' ? undefined : overlay.start}
              signatures={settings.signatures ?? {}}
              onMailbox={(accountId, sheet) => setOverlay(sheet === 'autoreply' ? { name: 'autoreply', accountIds: [accountId] } : { name: 'filters', accountIds: [accountId] })}
              onSave={saveAccount}
              onChanged={refreshAccounts}
              // Signed and encrypted mail is read differently with or without a certificate, so drop the cached bodies.
              onCertificate={() => (bodies.forgetSecured(), refreshAccounts())}
            />
          )}
          {overlay.section === 'calendars' && <SectionHeading title={t('Calendar')} section="calendar" settings={settings} onTurn={turnSection} />}
          {overlay.section === 'calendars' && calendar.calendarOn && (
            <CalendarSettings
              accounts={accounts}
              calendars={calendar.calendarVersion ? calendar.calendars : null}
              zone={settings.calendarZone}
              onZone={(calendarZone) => saveSettings({ calendarZone })}
              weekStart={settings.weekStart}
              onWeekStart={(weekStart) => saveSettings({ weekStart })}
              doneHidden={tasks.doneHidden}
              onDoneHidden={tasks.tasksOn ? (calendarDoneHidden) => saveSettings({ calendarDoneHidden }) : undefined}
              declinedHidden={calendar.declinedHidden}
              onDeclinedHidden={(calendarDeclinedHidden) => saveSettings({ calendarDeclinedHidden })}
              onSubscribe={() => setOverlay({ name: 'subscribe-calendar', fromSettings: true })}
              onChanged={() => Promise.all([calendar.refreshCalendars(), refreshAccounts()])}
            />
          )}
          {overlay.section === 'address-books' && (
            <>
              <SectionHeading title={t('People')} section="people" settings={settings} onTurn={turnSection} />
              <AddressBookSettings accounts={accounts} onChanged={people.addressBooksChanged} />
              <Blocked settings={settings} onUnblock={(address) => people.unblockPerson(address)} />
            </>
          )}
          {overlay.section === 'tasks' && <SectionHeading title={t('Tasks')} section="tasks" settings={settings} onTurn={turnSection} />}
          {overlay.section === 'tasks' && tasks.tasksOn && <TaskListSettings accounts={accounts} onChanged={() => (tasks.refreshTasks(), refreshAccounts())} onManageCalendars={() => openSettings('calendars')} />}
          {overlay.section === 'writing' && (
            <WritingSettings
              settings={settings}
              templates={templates}
              onSave={saveSettings}
              onTemplates={setTemplates}
              onVoice={(voice) => setSettings((s) => ({ ...s, voice }))}
            />
          )}
          {overlay.section === 'identities' && <IdentitySettings accounts={accounts} identities={identities} settings={settings} onSave={saveIdentities} />}
          {overlay.section === 'feeds' && <SectionHeading title={t('Feeds')} section="feeds" settings={settings} onTurn={turnSection} />}
          {overlay.section === 'feeds' && sectionOn(settings, 'feeds') && (
            <FeedSettings
              behind={settings.feedsBehind === true}
              browser={desktop.browser ?? null}
              order={settings.feedOrder ?? 'newest'}
              onOrder={(feedOrder) => saveSettings({ feedOrder })}
              click={settings.feedClick ?? 'read'}
              onClick={(feedClick) => saveSettings({ feedClick })}
              // Only macOS can open a page without bringing the browser to the front.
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
              canExport={desktop.saveAll}
              exporting={overlay.start?.name === 'export'}
              onImported={(shown) => (setSettings(shown), refreshAccounts(), refreshTemplates())}
            />
          )}
          {overlay.section === 'booking' && <BookingSettings calendars={calendar.calendars} accounts={accounts} onCopy={booking.copyBookingLink} />}
          {overlay.section === 'server' && <ServerSettings />}
          {overlay.section === 'extensions' && <ExtensionSettings extensions={scope.extensions.extensions} onTurn={scope.extensions.turn} />}
          {overlay.section === 'ai' && <AiSettings state={settings.ai ?? OFF} accounts={accounts} onChange={(ai) => setSettings((s) => ({ ...s, ai }))} onTour={settings.toursTaken?.includes('ai') ? undefined : () => (setOverlay(null), setTouring('ai'))} />}
        </SettingsWindow>
      )}
    </>
  )
}

/** The composer, the file-drop hint, the toast and the context menus. */
function writingOverlays(scope: AppOverlaysScope) {
  const { people, booking } = scope
  const { isDoneless, rowMenu } = scope.triage
  const { templates, composing, saveTemplate, closed, send, sendLater, closeComposer, openWindow, bccRequest, setExposed } = scope.composer
  const { filesOver } = scope.fileDrop
  const { importFolder, importInput, importFiles } = scope.files
  const { settings, desktop, setSettings, identities } = scope.data
  const { openSettings, undoLast } = scope.screen
  const { bookable } = booking
  const { accounts, kb, isFeed, sendAndDone } = scope
  return (
    <>
      {filesOver && (
        <div className="files-over" aria-hidden>
          {filesOver === 'import' ? t('Drop to import into {folder}', { folder: importFolder()?.name ?? '' }) : t('Drop to attach to a new message')}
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
          nudges={settings.nudges !== false}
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
      <ToastLine undo={undoLast} undoKey={kb('undo')} />
      {rowMenu}
      {people.personMenu && <ContextMenu x={people.personMenu.x} y={people.personMenu.y} items={people.personCommands(people.personMenu.person, true)} onClose={people.closePersonMenu} />}
      {people.groupMenu && <ContextMenu x={people.groupMenu.x} y={people.groupMenu.y} items={people.groupMenuCommands(people.groupMenu.group)} withKeys onClose={people.closeGroupMenu} />}
    </>
  )
}

/** What the overlays read of App's scope, plus the palette's commands, built when the palette shows. */
type AppOverlaysScope =Pick<
  AppScope,
  | 'composer' | 'data' | 'files' | 'list' | 'nav' | 'saved' | 'screen' | 'settingsOps' | 'triage' | 'folderOps' | 'feedOps'
  | 'calendar' | 'tasks' | 'people' | 'booking' | 'extensions' | 'tour' | 'kb' | 'peopleOn' | 'pane' | 'accounts'
  | 'accountsOf' | 'inFeeds' | 'fileDrop' | 'isFeed' | 'sendAndDone' | 'sections'
> & { commands: () => Command[] }
