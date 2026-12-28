import { SaveContactAccess } from '../people/SaveContact'
import { NewContactSheet } from '../people/NewContact'
import { DuplicateContacts } from '../people/DuplicateContacts'
import { Accounts } from '../settings/Accounts'
import { About } from '../settings/About'
import { t, tn } from '../i18n'
import { CalendarSettings, SubscribeCalendar } from '../calendar/Calendars'
import { AddressBookSettings, Blocked } from '../people/AddressBooks'
import { Availability } from '../calendar/Availability'
import { GoToDate } from '../calendar/GoToDate'
import { CalendarStatistics } from '../calendar/CalendarStatistics'
import { Composer } from '../compose/Composer'
import { SearchSettings } from '../settings/SearchSettings'
import { SplitSheet } from '../mail/Splits'
import { FeedSettings } from '../settings/Feeds'
import { AiSettings } from '../settings/Ai'
import { AskMail } from '../ai/AskMail'
import { IdentitySettings } from '../settings/Identities'
import { AutoReplySheet, FiltersSheet, NewFilterSheet } from '../settings/Mailbox'
import { Ask, Confirm } from '../components/Confirm'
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
import { mac } from '../platform'
import { Tooltip } from '../components/Tooltip'
import { Tour } from '../components/Tour'
import { When } from '../components/When'
import { WritingSettings } from '../settings/Writing'
import { TaskListSettings } from '../tasks/TaskLists'
import { ClearTrash, DeleteFolder } from '../mail/FolderDialogs'
import { DeleteTaskList } from '../tasks/DeleteTaskList'
import { listName } from '../tasks/tasks'
import { TOURS } from './tours'
import type { AppScope } from './scope'
import { ToastLine } from '../toast'
import { useKeyHints } from './keyHints'
import { toClipboard } from '../clipboard'
import { sectionOn } from '../../../server/sections.ts'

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

function tourOverlay(scope: AppOverlaysScope) {
  const { folderOps, calendar, tasks } = scope
  const { settings, desktop } = scope.data
  const { openSettings } = scope.screen
  const { makeDefault, placeReader } = scope.settingsOps
  const { touring, setTouring, live: tourLive } = scope.tour
  const { kb, peopleOn, pane } = scope
  const { calendarOn } = calendar
  const { tasksOn } = tasks
  const leaving = (go: () => void) => () => (setTouring(null), go())
  return (
    <>
      {touring && (
        <Tour
          key={touring}
          steps={TOURS.find((tour) => tour.name === touring)!.steps({
            kb,
            aiReady: settings.ai.ready,
            setUpAi: leaving(() => openSettings('ai')),
            makeDefault: desktop.mailApp === 'other' ? () => makeDefault('mailApp') : undefined,
            calendar: calendarOn,
            tasks: tasksOn,
            people: peopleOn,
            live: tourLive,
            addCalendar: () => openSettings('calendars'),
            addressBooks: () => openSettings('address-books'),
            reminders: leaving(() => openSettings('tasks')),
            searches: leaving(() => openSettings('searches')),
            settings: (section) => leaving(() => openSettings(section))(),
            beside: pane !== 'off',
            toggleBeside: () => placeReader(pane === 'off' ? 'right' : 'off'),
            newFolder: () => folderOps.newFolder(),
          })}
          onClose={() => setTouring(null)}
        />
      )}
    </>
  )
}

function sheetOverlays(scope: AppOverlaysScope) {
  const { folderOps, feedOps, tasks, people, calendar, booking, commands } = scope
  const { confirmed, move } = scope.triage
  const { inboxView, makeSplit, searches } = scope.saved
  const { settings, folders, notify } = scope.data
  const { overlay, setOverlay, setUnderneath, closeOverlay, openSettings } = scope.screen
  const { composing } = scope.composer
  const { showResults } = scope.nav
  const { foundWhileTyping } = scope
  const { turnSection } = scope.settingsOps
  const { setTouring } = scope.tour
  const { bookable } = booking
  const { accounts, sections } = scope
  const turnCalendar = (on: boolean) => on !== calendar.calendarOn && turnSection('calendar', on)
  const accountsOf = (ids: string[]) => accounts.filter((a) => ids.includes(a.id))
  return (
    <>
      {overlay?.name === 'palette' && (
        <Palette
          key={overlay.placeholder ?? ''}
          commands={overlay.commands ?? commands()}
          initial={overlay.text}
          placeholder={overlay.placeholder}
          typed={overlay.typed}
          onClose={closeOverlay}
        />
      )}
      {overlay?.name === 'when' && <When title={overlay.title} choices={overlay.choices} onPick={overlay.onPick} onClose={closeOverlay} />}
      {overlay?.name === 'go-date' && <GoToDate onPick={calendar.showDay} onClose={closeOverlay} />}
      {overlay?.name === 'calendar-statistics' && <CalendarStatistics calendars={calendar.calendars} accounts={accounts} version={calendar.calendarVersion} onClose={closeOverlay} />}
      {overlay?.name === 'shortcuts' && <Shortcuts on={sections.map((s) => s.id)} onClose={closeOverlay} onChange={() => openSettings('shortcuts')} />}
      {overlay?.name === 'about' && <About onClose={closeOverlay} />}
      {overlay?.name === 'source' && <Source summary={overlay.summary} onClose={closeOverlay} />}
      {overlay?.name === 'file' && <FileViewer files={overlay.files} at={overlay.at} onClose={closeOverlay} />}
      {overlay?.name === 'subscribe' && <Subscribe onDone={feedOps.showFollowed} onClose={closeOverlay} />}
      {overlay?.name === 'delete-folder' && (
        <DeleteFolder {...overlay} onConfirm={() => folderOps.confirmDeleteFolder(overlay.account, overlay.folder)} onClose={closeOverlay} />
      )}
      {overlay?.name === 'delete-task-list' && (
        <DeleteTaskList name={listName(overlay.list, accounts)} tasks={tasks.tasksIn(overlay.list)} onConfirm={() => tasks.confirmDeleteTaskList(overlay.list)} onClose={closeOverlay} />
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
          onClose={closeOverlay}
        />
      )}
      {overlay?.name === 'confirm' && (
        <Confirm
          title={overlay.title}
          detail={overlay.detail ?? ''}
          confirm={overlay.confirm}
          cancel={overlay.cancel ?? t('Cancel')}
          danger={overlay.danger}
          onConfirm={overlay.run}
          onClose={closeOverlay}
        />
      )}
      {overlay?.name === 'clear-trash' && <ClearTrash trashes={overlay.trashes} onConfirm={() => folderOps.confirmClearTrash(overlay.trashes)} onClose={closeOverlay} />}
      {overlay?.name === 'save-contact' && (
        <SaveContactAccess
          account={overlay.account}
          title={overlay.title}
          error={overlay.error}
          onAllowed={() => (closeOverlay(), overlay.retry())}
          onClose={closeOverlay}
        />
      )}
      {overlay?.name === 'new-contact' && (
        <NewContactSheet places={people.contactPlaces()} onSave={people.saveNewContact} onManage={() => openSettings('address-books')} onClose={closeOverlay} />
      )}
      {overlay?.name === 'duplicates' && <DuplicateContacts accounts={accounts} version={people.peopleVersion} onMerged={people.merged} onClose={closeOverlay} />}
      {overlay?.name === 'used-for' && !composing && (
        <Ask
          title={t('Use Dispatch for')}
          answers={[
            { label: t('Mail only'), key: 'M', run: () => turnCalendar(false) },
            { label: t('Mail and Calendar'), key: 'C', main: true, run: () => turnCalendar(true) },
          ]}
          onClose={() => (setUnderneath(null), setTouring('window'))}
        />
      )}
      {calendar.dialogs.element}
      {calendar.eventsInput}
      {people.contactsInput}
      {tasks.dialogs.element}
      {overlay?.name === 'booking-link' && bookable && (
        <Availability
          copying
          to={[]}
          accounts={accounts}
          accountId={accounts[0]?.id ?? ''}
          ownLink={bookable.personal.open ? bookable.url : null}
          onCopyOwn={() => (closeOverlay(), booking.copyBookingLink())}
          onInsert={(text) => {
            closeOverlay()
            void toClipboard(text, t('Copied a booking link'))
          }}
          onClose={closeOverlay}
        />
      )}
      {overlay?.name === 'subscribe-calendar' && <SubscribeCalendar url={overlay.url} onDone={(c) => (calendar.refreshCalendars(), notify(t('Subscribed to {feed}', { feed: c.name })))} onClose={() => (overlay.fromSettings ? openSettings('calendars') : closeOverlay())} />}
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
          onClose={closeOverlay}
        />
      )}
      {overlay?.name === 'filters' && (
        <FiltersSheet
          accounts={overlay.accountIds ? accountsOf(overlay.accountIds) : accounts}
          folders={folders}
          onNew={(a) => setOverlay({ name: 'new-filter', accountIds: [a.id] })}
          onClose={closeOverlay}
        />
      )}
      {overlay?.name === 'split' && <SplitSheet inbox={inboxView} query={overlay.query} onSplit={makeSplit} onClose={closeOverlay} />}
      {overlay?.name === 'new-filter' && (
        <NewFilterSheet
          accounts={accountsOf(overlay.accountIds)}
          all={accounts}
          folders={folders}
          searches={searches}
          query={overlay.query}
          onSaved={(count) => notify(count > 1 ? t('Filter added to {n} accounts', { n: count }) : t('Filter added'))}
          onClose={closeOverlay}
        />
      )}
      {overlay?.name === 'ask' && (
        <AskMail
          context={foundWhileTyping.context}
          onOpen={(entry) => (closeOverlay(), foundWhileTyping.onOpen(entry))}
          onSearch={(query) => (closeOverlay(), showResults(query))}
          onClose={closeOverlay}
          voice={settings.voice}
        />
      )}
    </>
  )
}

function settingsOverlay(scope: AppOverlaysScope) {
  const { tasks, people, calendar, booking } = scope
  const { templates, refreshTemplates, setTemplates } = scope.composer
  const { searches, whereOf, saveSearches, filterIn, splitsShown } = scope.saved
  const { settings, desktop, setSettings, saveSettings, identities, refreshAccounts, refreshFolders, refreshUnread, defaultSendingAccount } = scope.data
  const { overlay, setOverlay, closeOverlay, openSettings } = scope.screen
  const { openAtLogin, updateDispatch, makeDefault, saveIdentities, saveAccount, turnSection } = scope.settingsOps
  const { refresh } = scope.list
  const { bookable } = booking
  const { accounts, inFeeds } = scope
  const { setTouring } = scope.tour
  return (
    <>
      {overlay?.name === 'settings' && (
        <SettingsWindow section={overlay.section} settings={settings} hidden={bookable ? [] : ['booking']} onSection={(section) => openSettings(section)} onClose={() => (closeOverlay(), booking.refreshBooking())}>
          {overlay.section === 'general' && (
            <GeneralSettings settings={settings} mailApp={desktop.mailApp} login={desktop.login} updates={desktop.updates ?? null} keyring={desktop.keyring} spotlight={desktop.spotlight} menuBar={desktop.menuBar} onMakeDefault={() => makeDefault('mailApp')} onLogin={openAtLogin} onUpdates={updateDispatch} onSave={saveSettings} />
          )}
          {overlay.section === 'reading' && <ReadingSettings settings={settings} onSave={saveSettings} />}
          {overlay.section === 'notifications' && <NotificationSettings settings={settings} accounts={accounts} onSave={saveSettings} />}
          {overlay.section === 'appearance' && <AppearanceSettings appearance={settings.appearance} single={accounts.length < 2} onChange={(appearance) => saveSettings({ appearance })} />}
          {overlay.section === 'shortcuts' && <ShortcutSettings keys={settings.keys} extensions={scope.extensions.commands} onSave={(keys) => saveSettings({ keys })} />}
          {overlay.section === 'accounts' && (
            <Accounts
              accounts={accounts}
              start={overlay.start?.name === 'export' ? undefined : overlay.start}
              signatures={settings.signatures}
              onMailbox={(accountId, sheet) => setOverlay(sheet === 'autoreply' ? { name: 'autoreply', accountIds: [accountId] } : { name: 'filters', accountIds: [accountId] })}
              onSave={saveAccount}
              onChanged={refreshAccounts}
              onCertificate={() => (scope.recheckSafety(), refreshAccounts())}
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
              plan={settings.planCalendar}
              onPlan={(planCalendar) => saveSettings({ planCalendar })}
              batches={settings.planBatches}
              onBatches={(planBatches) => saveSettings({ planBatches })}
              moves={settings.planMoves}
              onMoves={(planMoves) => saveSettings({ planMoves })}
              moveHours={settings.planMoveHours}
              onMoveHours={(planMoveHours) => saveSettings({ planMoveHours })}
              daysOff={settings.planDaysOff}
              onDaysOff={(planDaysOff) => saveSettings({ planDaysOff })}
              doneHidden={calendar.doneHidden}
              onDoneHidden={calendar.showsTasks ? (calendarDoneHidden) => saveSettings({ calendarDoneHidden }) : undefined}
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
          {overlay.section === 'tasks' && tasks.tasksOn && <TaskListSettings accounts={accounts} onChanged={() => Promise.all([tasks.refreshTasks(), refreshAccounts()])} onManageCalendars={() => openSettings('calendars')} />}
          {overlay.section === 'writing' && (
            <WritingSettings
              settings={settings}
              accounts={accounts}
              defaultSendingAccount={defaultSendingAccount}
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
              behind={settings.feedsBehind}
              browser={desktop.browser ?? null}
              order={settings.feedOrder}
              onOrder={(feedOrder) => saveSettings({ feedOrder })}
              click={settings.feedClick}
              onClick={(feedClick) => saveSettings({ feedClick })}
              // Only macOS can open a page without bringing the browser to the front.
              onBehind={desktop.open && mac ? (feedsBehind) => saveSettings({ feedsBehind }) : undefined}
              onSubscribe={() => setOverlay({ name: 'subscribe' })}
              onChanged={() => (refreshFolders().catch(() => {}), refreshUnread(), inFeeds && refresh())}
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
          {overlay.section === 'ai' && <AiSettings state={settings.ai} accounts={accounts} onChange={(ai) => setSettings((s) => ({ ...s, ai }))} onTour={settings.toursTaken.includes('ai') ? undefined : () => (closeOverlay(), setTouring('ai'))} />}
        </SettingsWindow>
      )}
    </>
  )
}

function writingOverlays(scope: AppOverlaysScope) {
  const { people, booking } = scope
  const { canMarkDone, rowMenu } = scope.triage
  const { templates, composing, saveTemplate, closed, send, sendLater, closeComposer, openWindow, bccRequest, setExposed } = scope.composer
  const { dropHint } = scope.fileDrop
  const { importInput } = scope.files
  const { settings, desktop, setSettings, identities } = scope.data
  const { openSettings, undoLast } = scope.screen
  const { bookable } = booking
  const { accounts, kb, sendAndDone } = scope
  return (
    <>
      {dropHint && (
        <div className="files-over" aria-hidden>
          {dropHint}
        </div>
      )}
      {importInput}
      {composing && (
        <Composer
          key={composing.draft.kept}
          draft={composing.draft}
          attaching={composing.attaching}
          error={composing.error}
          accounts={accounts}
          identities={identities}
          signatures={settings.signatures}
          snippets={settings.snippets}
          ai={settings.ai.ready}
          voice={settings.voice}
          listen={composing.listen}
          onVoice={(voice) => setSettings((s) => ({ ...s, voice }))}
          onVoiceSettings={() => openSettings('writing')}
          spellcheck={settings.spellcheck}
          nudges={settings.nudges}
          templates={templates}
          onSaveTemplate={saveTemplate}
          onSend={(draft, saved) => (closed(), send(draft, undefined, saved))}
          onSendAndDone={composing.thread && canMarkDone(composing.thread) ? (draft, saved) => sendAndDone(draft, saved, composing.thread!) : undefined}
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

type AppOverlaysScope = Pick<
  AppScope,
  | 'composer' | 'data' | 'files' | 'list' | 'nav' | 'saved' | 'screen' | 'settingsOps' | 'triage' | 'folderOps' | 'feedOps'
  | 'calendar' | 'tasks' | 'people' | 'booking' | 'extensions' | 'tour' | 'kb' | 'peopleOn' | 'pane' | 'accounts'
  | 'inFeeds' | 'fileDrop' | 'sendAndDone' | 'sections' | 'foundWhileTyping' | 'recheckSafety'
> & { commands: () => Command[] }
