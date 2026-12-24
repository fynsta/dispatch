import { t } from '../i18n'
import { classes } from '../classes'
import { FEEDS } from '../../../server/mail/listed.ts'
import { CalendarView } from '../calendar/CalendarView'
import { DayPanel } from '../calendar/DayPanel'
import { EventDetail } from '../calendar/EventDetail'
import { eventStyle } from '../calendar/calendar'
import { Contacts } from '../people/Contacts'
import { withAll } from '../people/contactList'
import { PersonAside, PersonPanel } from '../people/PersonPanel'
import { displayName } from '../../../server/text/addresses.ts'
import { PeoplePicked } from '../people/PeoplePicked'
import { contactOf, ContactForm } from '../people/ContactForm'
import { PersonFoot, PersonInPeople } from '../people/PersonInPeople'
import { Reader } from '../mail/Reader'
import { translatableOf } from '../ai/Translation'
import { Kept } from '../components/Kept'
import { Sash } from '../components/Sash'
import { mac } from '../platform'
import { labelsOn, type Thread } from '../mail/threads'
import { isFeed } from '../mail/threadFacts'
import { namedInReader } from '../mail/folders'
import { TasksView } from '../tasks/TasksView'
import { EntryPreview } from '../list/EntryPreview'
import { listOf } from './sections'
import { headsSplit, listHead, readerBar } from './toolbars'
import type { Invite } from '../../../server/api/calendar.ts'
import type { AppLayoutScope } from './layout'
import type { Person } from '../../../server/api/person.ts'
import type { Summary } from '../../../server/api/mail.ts'

export function besidePane(scope: AppLayoutScope) {
  const { openThread } = scope.list
  const { besideList, pane, messageList } = scope
  const { sizeOf, measured, cramped, squeezed, measureRoom, sash, hidingSash, listMax } = scope.space
  const listSize = pane === 'below' ? 'listHeight' : 'list'
  const split = headsSplit(scope)
  return (
    <div ref={measureRoom} className={classes('beside', besideList && `split ${pane}`, besideList && openThread && 'reading', measured && cramped && 'cramped', measured && squeezed && 'squeezed', sizeOf('person') === 0 && 'person-hiding', sizeOf('day') === 0 && 'day-hiding', (sizeOf('list') === 0 || sizeOf('listHeight') === 0) && 'list-hiding')}>
      <div className="panes">
        {besideList && (
          <>
            <div className="pane listed">
              {split && listHead(scope)}
              <main>
                <Kept shown={listOf(scope.section)} page={messageList} />
              </main>
            </div>
            <Sash
              label="list"
              down={pane === 'below'}
              sizes="before"
              {...(openThread ? hidingSash(listSize, () => scope.settingsOps.placeReader('off'), listMax) : sash(listSize, listMax))}
            />
          </>
        )}
        <div className="pane">
          {split && readerBar(scope)}
          <main>
            <Kept shown={scope.section} page={sectionPage(scope)} />
          </main>
        </div>
      </div>
      {personSide(scope)}
      {daySide(scope)}
    </div>
  )
}

function sectionPage(scope: AppLayoutScope) {
  const { calendar, tasks, people, section, accounts, inContacts } = scope
  const { openThread } = scope.list
  const { sash, tasksMax } = scope.space
  if (section === 'calendar')
    return (
      <CalendarView
        ref={calendar.calendarView}
        calendars={calendar.calendars}
        accounts={accounts}
        version={calendar.calendarVersion}
        renamed={calendar.renamed}
        declinedHidden={calendar.declinedHidden}
        actions={calendar.dialogs.actions}
        pending={calendar.dialogs.pending}
        mode={calendar.calendarMode}
        onMode={calendar.setCalendarMode}
        onSettled={calendar.dialogs.settle}
        onManage={() => scope.screen.openSettings('calendars')}
        tasks={tasks.calendarTasks}
        onPerson={people.showPerson}
        onOpenMail={tasks.openTaskMail}
        onView={calendar.setViewed}
      />
    )
  if (section === 'tasks')
    return (
      <TasksView
        ref={tasks.tasksView}
        data={tasks.taskData}
        renamed={tasks.renamed}
        accounts={accounts}
        actions={tasks.actions}
        mode={tasks.taskMode}
        onMode={tasks.setTaskMode}
        focus={tasks.taskFocus}
        onFocus={tasks.setTaskFocus}
        onDragging={tasks.setDraggedTasks}
        onOpenMail={tasks.openTaskMail}
        onPickList={tasks.chooseTaskList}
        listMenu={tasks.taskListMenu}
        sash={sash('tasks', tasksMax)}
        onPerson={people.showPerson}
      />
    )
  if (inContacts)
    return (
      <Contacts
        contacts={people.contacts}
        shown={people.contactsShown}
        selection={people.selection}
        onOpen={(c) => people.searchWith(withAll(c))}
        onWriteGroup={people.writeToGroup}
        onMenu={(c, at) => people.openPersonMenu({ name: c.name, address: c.address, inGroup: c.inGroup }, at)}
        order={people.order}
        onOrder={people.showOrder}
        group={people.shownGroup}
        onAddPeople={people.addPeople}
        onGroupMenu={people.openGroupMenu}
        onTakeOut={people.takeOut}
        duplicates={people.duplicates}
        onDuplicates={people.findDuplicates}
      />
    )
  return <Kept shown={openThread ? 'reader' : 'list'} page={listPage(scope)} drop={openThread ? [] : ['reader']} />
}

function listPage(scope: AppLayoutScope) {
  const { calendar, tasks, people, besideList, arrived, lone, messageList, results, accounts } = scope
  const { openThread } = scope.list
  const { shownConversation } = scope.composer
  if (previewsPerson(scope) && people.shownPerson) return <div className="result-preview">{personPanel(scope, people.shownPerson)}</div>
  if (besideList && results.previewed)
    return <EntryPreview entry={results.previewed} calendar={calendar} tasks={tasks} accounts={accounts} onPerson={people.showPerson} onClose={scope.list.selectNearestConversation} />
  if (openThread) return shownConversation ? conversationReader(scope, openThread, shownConversation) : <div className="empty" />
  return arrived && !lone && !besideList ? messageList : <div className="empty" />
}

function conversationReader(scope: AppLayoutScope, thread: Thread, conversation: NonNullable<AppLayoutScope['composer']['shownConversation']>) {
  const { calendar, tasks, people, feedIcons, startAt, safetyVersion, mailVersion, reader, images, openMail } = scope
  const { settings, addToSetting, desktop, bodies } = scope.data
  const { reply, outgoingOf, editDraft, writeToFrom } = scope.composer
  const { isMuted, shownLabels, discardDrafts, unsubscribe, openPage, readOnOpen, markDone, canMarkDone } = scope.triage
  const removeInvite = (invite: Invite) =>
    invite.event &&
    calendar.dialogs.actions.remove({ id: invite.event, summary: invite.summary, repeats: Boolean(invite.repeat) }, { now: true, then: canMarkDone(thread) ? () => markDone([thread]) : undefined })
  const answeredInvite = () => thread.messages.length === 1 && canMarkDone(thread) && markDone([thread])
  const { look, saveAttachments } = scope.files
  const { calendarOn } = calendar
  const { isOwn } = people
  const feed = isFeed(thread)
  const labels = shownLabels(thread.accountId, labelsOn(scope.list.openConversation ?? thread.messages))
  return (
    <Reader
      key={thread.id}
      startAt={startAt?.thread === thread.id ? startAt.message : undefined}
      thread={thread}
      conversation={conversation}
      sending={(m) => outgoingOf(m)?.state}
      isOwn={isOwn}
      bodies={bodies}
      safetyVersion={safetyVersion}
      images={images}
      dismissed={settings.dismissedWarnings}
      trustedSenders={settings.trustedSenders}
      onDismiss={scope.settingsOps.dismissWarning}
      muted={isMuted(thread)}
      labels={labels}
      onLabel={(path) => scope.nav.showLabel(thread.accountId, path)}
      folderOf={feed ? undefined : folderShown(scope, labels)}
      ai={settings.ai.ready && !feed}
      translator={translatableOf(settings)}
      untranslated={settings.untranslated}
      onUntranslated={(language) => addToSetting('untranslated', language)}
      alwaysTranslated={settings.alwaysTranslated}
      onAlwaysTranslated={(language) => addToSetting('alwaysTranslated', language)}
      voice={settings.voice}
      control={reader}
      onLoaded={(summary, message) => {
        people.copied(summary, message.cc)
        calendar.inviteRead(thread.id, message.invite)
        if (!summary.seen) readOnOpen(summary)
      }}
      onReply={(kind, to) => reply(kind, false, to)}
      onDraft={(m, now) => editDraft(m, now, false, thread)}
      onDiscard={(m) => discardDrafts([m])}
      quickLook={look}
      thumbnails={desktop.thumbnails}
      onSaveAll={saveAttachments}
      onFocused={people.focus}
      onPerson={feed ? undefined : people.clicked}
      onFeed={(name) => scope.looking.show({ account: FEEDS, folder: name })}
      onPersonMenu={feed ? undefined : (p, at) => !isOwn(p) && people.openPersonMenu(p, at)}
      onShowInvite={calendarOn ? calendar.showInvite : undefined}
      onInvite={(invite) => calendar.inviteRead(thread.id, invite)}
      onRemoveInvite={calendarOn ? removeInvite : undefined}
      onAnsweredInvite={answeredInvite}
      cardsVersion={calendar.calendarVersion + mailVersion}
      onUnsubscribe={() => unsubscribe([thread])}
      feedIcons={feedIcons}
      onOpenLink={openPage}
      onOpenAs={desktop.open && mac ? openPage : undefined}
      onWriteTo={writeToFrom}
      opensBehind={settings.feedsBehind}
      onOpenMail={(messageId) => openMail(messageId, thread.accountId)}
      onShowEvent={calendarOn ? calendar.showEvent : undefined}
      onAddEvents={calendarOn ? (drafts) => calendar.dialogs.actions.makeAll(drafts, thread.accountId) : undefined}
      onImportEvents={calendarOn ? calendar.importEvents : undefined}
      onSuggested={tasks.suggestedFor(thread)}
      strip={tasks.stripOf(thread)}
    />
  )
}

function folderShown(scope: AppLayoutScope, labels: { name: string }[]) {
  const { folders, folderLabelOf } = scope.data
  const { view, viewRole } = scope.looking
  const viewed = { folder: view.folder, role: viewRole, labels: labels.map((l) => l.name) }
  return (m: Summary) => (namedInReader({ folder: m.folder, role: folders[m.accountId]?.roleOf(m.folder) ?? null }, viewed) ? folderLabelOf(m.accountId, m.folder) : undefined)
}

const previewsPerson = (scope: AppLayoutScope) => scope.besideList && scope.results.previewed?.kind === 'person'

function personPanel(scope: AppLayoutScope, person: Person) {
  const { calendar, people, accounts, inContacts } = scope
  const whole = inContacts || previewsPerson(scope)
  if (people.editing && people.personInfo)
    return (
      <PersonAside label={people.personInfo.name || displayName(person)} over={people.personOver} always={whole}>
        <ContactForm title={t('Edit contact')} contact={contactOf(people.personInfo)} onSave={(fields) => people.saveEdits(people.editing!, fields)} onCancel={people.stopEditing}>
          {people.personInfo.savedIn && <p className="muted small">{t('Saved in {place}', { place: people.personInfo.savedIn })}</p>}
        </ContactForm>
      </PersonAside>
    )
  return (
    <PersonPanel
      person={person}
      people={people.peopleHere}
      info={people.personInfo}
      rows={people.personRows}
      accounts={accounts}
      isOwn={people.isOwn}
      selected={people.personRow}
      over={people.personOver}
      always={whole}
      onPerson={(p) => people.pick(p.address!)}
      onWrite={() => people.writeToPerson()}
      onSearch={people.searchWith}
      onAllowed={people.askAgain}
      onMenu={(at) => people.openPersonMenu(person, at)}
      onClose={previewsPerson(scope) ? scope.list.selectNearestConversation : people.hidePerson}
      onOpen={people.openPersonRow}
      onCopy={people.copyAddress}
      quickLook={people.fileLook}
      onWriteTo={(address) => people.writeToPerson({ name: person.name, address })}
      onDone={(summary) => people.doneWith(summary, scope.triage.markDone)}
      onEdit={() => people.editPerson(person.address!.toLowerCase())}
      after={
        whole &&
        people.personInfo && (
          <PersonFoot
            info={people.personInfo}
            groups={people.personGroups}
            onGroup={(g) => people.showContacts('groups', g.id)}
            onAddToGroup={people.canGroup ? () => people.addToGroup([person]) : undefined}
            onStopSyncing={() => void people.stopSyncing(people.personInfo!.address, people.personInfo!.name)}
          />
        )
      }
    >
      {whole && people.personInfo && (
        <PersonInPeople
          info={people.personInfo}
          calendars={calendar.calendars}
          accounts={accounts}
          onEvent={scope.calendar.showEvent}
          onSave={people.canSave(person.address!) ? () => people.saveShown() : undefined}
          onAddToContact={people.canAddToContact(person.address!) ? () => people.addShownToContact() : undefined}
          copyTo={people.copyShownTo}
          onCopy={(account) => void people.copyShown(account)}
          onKeepApart={() => void people.keepShownApart()}
        />
      )}
    </PersonPanel>
  )
}

function personSide(scope: AppLayoutScope) {
  const { calendar, tasks, people, inContacts } = scope
  const { squeezed, cramped, measured, sash, hidingSash, panelMax } = scope.space
  const shown = people.personVisible ? people.shownPerson : null
  const meeting = calendar.calendarOn && !inContacts && !people.picked ? calendar.eventIn(scope.list.openThread?.id) : null
  const hidePerson = () => (people.setPersonOver(false), people.savePerson({ hidden: true }))
  return (
    <>
      {shown && !previewsPerson(scope) && (inContacts ? !squeezed : !cramped || !measured) && (
        <Sash label="person panel" sizes="after" {...(inContacts ? sash('person', panelMax) : hidingSash('person', hidePerson, panelMax))} />
      )}
      {inContacts && people.markedPeople.length > 1 ? (
        <PeoplePicked
          people={people.markedPeople}
          onWrite={() => people.writeToPeople(people.markedPeople)}
          onAddToGroup={() => people.addToGroup(people.markedPeople)}
          onNewGroup={() => people.newGroupOf(people.markedPeople)}
          onSearch={people.searchChosen}
          onClear={people.selection.uncheckAll}
        />
      ) : shown && meeting ? (
        <div className={classes('person', 'person-event-panel', people.personOver && 'over')}>
          <EventDetail
            id={meeting.id}
            style={eventStyle(meeting.color ?? 'var(--accent)')}
            version={calendar.calendarVersion}
            renamed={calendar.renamed}
            actions={calendar.dialogs.actions}
            onClose={people.hidePerson}
            onPerson={(address) => people.clicked({ address })}
            onOpenMail={tasks.openTaskMail}
          />
        </div>
      ) : (
        shown && !previewsPerson(scope) && personPanel(scope, shown)
      )}
    </>
  )
}

function daySide(scope: AppLayoutScope) {
  const { calendar, tasks, people, accounts } = scope
  const { dayShown, setDayShown } = calendar
  const { cramped, measured, hidingSash, panelMax } = scope.space
  if (!dayShown || scope.elsewhere) return null
  return (
    <>
      {(!cramped || !measured) && <Sash label="day" sizes="after" {...hidingSash('day', () => setDayShown(null), panelMax)} />}
      <DayPanel
        day={dayShown}
        proposed={calendar.invitedIn(scope.list.openThread?.id)}
        calendars={calendar.calendars}
        accounts={accounts}
        version={calendar.calendarVersion}
        renamed={calendar.renamed}
        declinedHidden={calendar.declinedHidden}
        actions={calendar.dialogs.actions}
        pending={calendar.dialogs.pending}
        onSettled={calendar.dialogs.settle}
        onDay={setDayShown}
        onClose={() => setDayShown(null)}
        tasks={tasks.calendarTasks}
        onPerson={people.showPerson}
        onOpenMail={tasks.openTaskMail}
      />
    </>
  )
}
