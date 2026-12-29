import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { call, type ServerError } from '../api'
import { accountName } from '../../../server/accounts/names.ts'
import { AllowAccess } from './Access'
import { useWork } from '../useWork'
import { useSettingsUndo } from './undoing'
import { Action } from '../components/Action'
import { CloseButton, Dialog } from '../components/Dialog'
import { Confirm } from '../components/Confirm'
import { DatePicker } from '../components/DatePicker'
import { Checkbox, Radio } from '../components/Controls'
import { Select } from '../components/Select'
import { TextArea, TextBox } from '../components/TextBox'
import { addDays, dayKey } from '../../../server/text/dates.ts'
import { providerOf } from '../../../server/mail/providers.ts'
import { folderName, NO_FOLDERS } from '../mail/folders'
import { either, listed, t } from '../i18n'
import type { Account } from '../../../server/api/accounts.ts'
import type { Audience, AutoReply, Filter, FilterThen, FilterWhen, Filters, Folders } from '../../../server/api/mail.ts'
import type { SavedSearch } from '../../../server/api/settings.ts'
import { phrase } from '../../../server/text/i18n.ts'
import { describeFilter, filterOf, termOf } from '../../../server/mail/filterwords.ts'
import { filtersMoveInto } from '../../../server/mail/foldernames.ts'

const madeIn = (account: Account) => {
  const { host } = providerOf(account)
  return host ? t('made in {app}', { app: host }) : t('made on your mail server')
}

const AUDIENCE: Record<Audience, string> = { all: phrase('Everyone'), contacts: phrase('Only my contacts'), organisation: phrase('Only my organization') }

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <Dialog className="sheet writing mailbox" label={title} onClose={onClose}>
      <CloseButton onClick={onClose} />
      <h2>{title}</h2>
      {children}
    </Dialog>
  )
}

const setElsewhere = (accounts: Account[]) => t('Set the auto-reply for {accounts} on your mail provider’s website.', { accounts: listed(accounts.map(accountName)) })

const EMPTY: AutoReply ={ enabled: false, subject: '', text: '', start: null, end: null, audience: 'all' }

type Each<T> = { account: Account } & ({ value: T } | { error: ServerError })
type Problem = { account: Account; error: ServerError }
const failed = <T,>(each: Each<T>): each is Extract<Each<T>, Problem> => 'error' in each
const problemOf = (account: Account, e: unknown): Each<never> => ({ account, error: e as ServerError })

function useEach<T>(accounts: Account[], load: (account: Account) => Promise<T>) {
  const [loaded, setLoaded] = useState<Each<T>[] | null>(null)
  const ids = accounts.map((a) => a.id).join(' ')
  const reload = useCallback(() => {
    Promise.all(accounts.map((account) => load(account).then((value): Each<T> => ({ account, value }), (e) => problemOf(account, e)))).then(setLoaded)
  }, [ids])
  useEffect(reload, [reload])
  return [loaded, reload] as const
}

function Problems({ problems, named = false, onAllowed }: { problems: Problem[]; named?: boolean; onAllowed: () => void }) {
  return (
    <>
      {problems.map((p) => (
        <div key={p.account.id}>
          <p className="error small">{named ? `${accountName(p.account)}: ${p.error.message}` : p.error.message}</p>
          {p.error.access && <AllowAccess account={p.account} permission={p.error.permission} onAllowed={onAllowed} />}
        </div>
      ))}
    </>
  )
}

function titleFor(what: 'autoreply' | 'filter', accounts: Account[], all: Account[]) {
  const vars = { account: accounts.length === 1 ? accountName(accounts[0]) : '', n: accounts.length }
  const which = accounts.length === 1 ? 'one' : accounts.length === all.length ? 'all' : 'some'
  if (what === 'autoreply')
    return which === 'one' ? t('Auto-reply for {account}', vars) : which === 'all' ? t('Auto-reply for all accounts') : t('Auto-reply for {n} accounts', vars)
  return which === 'one' ? t('New filter for {account}', vars) : which === 'all' ? t('New filter for all accounts') : t('New filter for {n} accounts', vars)
}

export function AutoReplySheet({ accounts, all = accounts, onSaved, onClose }: { accounts: Account[]; all?: Account[]; onSaved: (reply: AutoReply, count: number) => void; onClose: () => void }) {
  const [loaded, reload] = useEach(accounts, (a) => call('GET /api/autoreply', { account: a.id }))
  const { cannotUndo } = useSettingsUndo()
  const [reply, setReply] = useState<AutoReply | null>(null)
  const [saving, setSaving] = useState<{ busy?: boolean; problems?: Problem[] } | null>(null)

  const usable = (loaded ?? []).flatMap((each) => (!failed(each) && each.value ? [{ account: each.account, state: each.value }] : []))
  useEffect(() => {
    if (loaded && !reply) setReply(usable[0]?.state.value ?? EMPTY)
  }, [loaded])

  const set = (change: Partial<AutoReply>) => setReply((r) => ({ ...(r ?? EMPTY), ...change }))

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!reply) return
    setSaving({ busy: true })
    const results = await Promise.all(
      usable.map(({ account }) => call('PUT /api/autoreply', { accountId: account.id, ...reply }).then((): Each<null> => ({ account, value: null }), (e) => problemOf(account, e))),
    )
    const problems = results.filter(failed)
    if (problems.length < results.length) void cannotUndo(Promise.resolve())
    if (!problems.length) {
      onSaved(reply, usable.length)
      return onClose()
    }
    setSaving({ problems })
  }

  const title = titleFor('autoreply', accounts, all)
  if (!loaded || !reply) return <Sheet title={title} onClose={onClose}><p className="muted">{t('Asking the mail servers…')}</p></Sheet>
  const problems = loaded.filter(failed)
  const unsupported = loaded.filter((each) => !failed(each) && !each.value).map((each) => each.account)
  if (!usable.length) {
    return (
      <Sheet title={title} onClose={onClose}>
        {problems.length > 0 && <Problems problems={problems} named={accounts.length > 1} onAllowed={reload} />}
        {unsupported.length > 0 && <p className="muted">{unsupported.length === 1 && unsupported[0].via ? t('Set a shared mailbox’s auto-reply in Outlook on the web.') : setElsewhere(unsupported)}</p>}
      </Sheet>
    )
  }
  const audiences = (['all', 'contacts', 'organisation'] as Audience[]).filter((a) => usable.every((u) => u.state.audiences.includes(a)))
  const schedule = usable.every((u) => u.state.schedule)
  const subject = usable.some((u) => u.state.where !== 'microsoft')
  return (
    <Sheet title={title} onClose={onClose}>
      <p className="muted small">{t('Each sender gets it once in a few days.')}</p>
      {unsupported.length > 0 && <p className="muted small">{setElsewhere(unsupported)}</p>}
      {problems.length > 0 && <Problems problems={problems} named={accounts.length > 1} onAllowed={reload} />}
      <form onSubmit={save}>
        <Checkbox label={t('Send an auto-reply')} checked={reply.enabled} onChange={(enabled) => set({ enabled })} />
        <fieldset disabled={!reply.enabled}>
          {subject && (
            <label className="stacked">
              <span>{t('Subject')}</span>
              <TextBox value={reply.subject} onChange={(e) => set({ subject: e.target.value })} placeholder={t('The subject of the message it answers')} />
            </label>
          )}
          <label className="stacked">
            <span>{t('Message')}</span>
            <TextArea rows={6} value={reply.text} onChange={(e) => set({ text: e.target.value })} placeholder={t('I’m away until Monday and will answer then.')} />
          </label>
          {schedule && (
            <>
              <Checkbox
                label={t('Only between two days')}
                checked={Boolean(reply.start)}
                onChange={(on) => set(on ? { start: dayKey(new Date()), end: dayKey(addDays(new Date(), 7)) } : { start: null, end: null })}
              />
              {reply.start && (
                <div className="dates">
                  <div className="stacked">
                    <span>{t('From')}</span>
                    <DatePicker label={t('From')} value={reply.start} onChange={(start) => set({ start, end: reply.end && reply.end >= start ? reply.end : start })} />
                  </div>
                  <div className="stacked">
                    <span>{t('Until')}</span>
                    <DatePicker label={t('Until')} value={reply.end ?? reply.start} min={reply.start} onChange={(end) => set({ end })} />
                  </div>
                </div>
              )}
            </>
          )}
          {audiences.length > 1 && (
            <div className="stacked" role="radiogroup" aria-labelledby="audience">
              <span id="audience">{t('Who gets it')}</span>
              {audiences.map((a) => (
                <Radio key={a} name="audience" label={t(AUDIENCE[a])} checked={reply.audience === a} onChange={() => set({ audience: a })} />
              ))}
            </div>
          )}
        </fieldset>
        {saving?.problems && <Problems problems={saving.problems} named={accounts.length > 1} onAllowed={() => setSaving(null)} />}
        <button className="primary wide" type="submit" disabled={Boolean(saving?.busy)}>
          {usable.length > 1 ? t('Save for {n} accounts', { n: usable.length }) : t('Save')}
        </button>
      </form>
    </Sheet>
  )
}

const described = (filter: Pick<Filter, 'when' | 'then'>, folders: Folders) =>
  describeFilter(filter, { t, either }, (path) => {
    const folder = folders.at(path)
    return folder ? folderName(folder) : path
  })

const WHEN_FIELDS = [
  { key: 'from', label: phrase('From'), placeholder: phrase('anna@example.com or example.com') },
  { key: 'to', label: phrase('To or Cc'), placeholder: phrase('team@example.com') },
  { key: 'subject', label: phrase('Subject has'), placeholder: phrase('Invoice') },
  { key: 'words', label: phrase('Has the words'), placeholder: phrase('unsubscribe') },
  { key: 'search', label: phrase('Matches the search'), placeholder: phrase('from:shop.com OR has:attachment') },
  { key: 'unless', label: phrase('Doesn’t have any of'), placeholder: phrase('refund “order canceled”') },
] as const

const THEN_CHECKS = [
  { key: 'archive', label: phrase('Archive it') },
  { key: 'read', label: phrase('Mark it read') },
  { key: 'star', label: phrase('Star it') },
  { key: 'trash', label: phrase('Delete it') },
] as const

type Draft = Pick<Filter, 'when' | 'then'> & { id?: string }

const onlyOf = (when: FilterWhen, can: (keyof FilterWhen)[]): FilterWhen => Object.fromEntries(Object.entries(when).filter(([key]) => can.includes(key as keyof FilterWhen)))

const targetsOf = (folders: Folders) => folders.all.filter(filtersMoveInto).map((f) => f.path)

type Can = Pick<Filters, 'where' | 'when' | 'then' | 'forwardsTo'>
type Together = Omit<Can, 'where'> & { note: string | null }

const shared = <T,>(lists: T[][]) => lists[0].filter((item) => lists.every((list) => list.includes(item)))

function together(cans: Can[]): Together {
  const then = shared(cans.map((c) => c.then))
  const gmails = cans.flatMap((c) => (c.forwardsTo ? [c.forwardsTo] : []))
  const forwardsTo = gmails.length ? shared(gmails) : undefined
  const serverless = !then.includes('forward') && cans.some((c) => c.where === 'dispatch' && !c.then.includes('forward'))
  const unconfirmed = then.includes('forward') && forwardsTo?.length === 0
  return {
    when: shared(cans.map((c) => c.when)),
    then,
    ...(forwardsTo && { forwardsTo }),
    note: serverless ? t('Forwarding needs a Dispatch server of your own.') : unconfirmed ? t('To forward, add an address under Forwarding in Gmail’s settings first.') : null,
  }
}

function ForwardField({ value, forwardsTo, onChange }: { value: string; forwardsTo?: string[]; onChange: (forward: string | undefined) => void }) {
  return (
    <label className="stacked">
      <span>{t('Forward it to')}</span>
      {forwardsTo ? (
        <Select value={value} onChange={(e) => onChange(e.target.value || undefined)}>
          <option value="">{t('Don’t forward it')}</option>
          {forwardsTo.map((address) => (
            <option key={address} value={address}>
              {address}
            </option>
          ))}
        </Select>
      ) : (
        <TextBox type="email" value={value} onChange={(e) => onChange(e.target.value || undefined)} placeholder={t('phone@example.com')} spellCheck={false} />
      )}
    </label>
  )
}

function FilterForm({ draft, can, targets, busy, label, onChange, onSave, onCancel }: {
  draft: Draft
  can: Together
  targets: string[]
  busy: boolean
  label: string
  onChange: (draft: Draft) => void
  onSave: () => void
  onCancel: () => void
}) {
  const { when, then, forwardsTo, note } = can
  const setWhen = (change: Partial<FilterWhen>) => onChange({ ...draft, when: { ...draft.when, ...change } })
  const setThen = (change: Partial<FilterThen>) => onChange({ ...draft, then: { ...draft.then, ...change } })
  const places = targets.map((path) => (
    <option key={path} value={path}>
      {path}
    </option>
  ))
  return (
    <form className="filter-edit" onSubmit={(e) => (e.preventDefault(), onSave())}>
      <h3>{t('Mail that is')}</h3>
      {WHEN_FIELDS.filter((f) => when.includes(f.key)).map((f) => (
        <label key={f.key} className="stacked">
          <span>{t(f.label)}</span>
          <TextBox value={draft.when[f.key] ?? ''} onChange={(e) => setWhen({ [f.key]: e.target.value })} placeholder={t(f.placeholder)} spellCheck={false} />
        </label>
      ))}
      {when.includes('attachment') && (
        <Checkbox label={t('Has attachments')} checked={Boolean(draft.when.attachment)} onChange={(attachment) => setWhen({ attachment })} />
      )}
      <h3>{t('Then')}</h3>
      {then.includes('folder') && (
        <label className="stacked">
          <span>{t('Move it to')}</span>
          <Select value={draft.then.folder ?? ''} onChange={(e) => setThen({ folder: e.target.value || undefined })} disabled={draft.then.trash}>
            <option value="">{t('Leave it where it is')}</option>
            {places}
          </Select>
        </label>
      )}
      {then.includes('label') && (
        <label className="stacked">
          <span>{t('Label it')}</span>
          <Select value={draft.then.label ?? ''} onChange={(e) => setThen({ label: e.target.value || undefined })} disabled={Boolean(draft.then.folder || draft.then.trash)}>
            <option value="">{t('No label')}</option>
            {places}
          </Select>
        </label>
      )}
      {THEN_CHECKS.filter((c) => then.includes(c.key)).map((c) => (
        <Checkbox
          key={c.key}
          label={t(c.label)}
          checked={Boolean(draft.then[c.key])}
          disabled={c.key === 'archive' && Boolean(draft.then.folder || draft.then.trash)}
          onChange={(on) => setThen({ [c.key]: on })}
        />
      ))}
      {then.includes('forward') && (forwardsTo?.length !== 0) && <ForwardField value={draft.then.forward ?? ''} forwardsTo={forwardsTo} onChange={(forward) => setThen({ forward })} />}
      {note && <p className="muted small">{note}</p>}
      <div className="buttons">
        <button type="button" className="ghost" onClick={onCancel}>
          {t('Cancel')}
        </button>
        <button type="submit" className="primary" disabled={busy}>
          {label}
        </button>
      </div>
    </form>
  )
}

function AccountFilters({ account, start, folders, heading, onNew }: { account: Account; start: Each<Filters>; folders: Folders; heading: boolean; onNew: () => void }) {
  const [loaded, setLoaded] = useState(start)
  const [editing, setEditing] = useState<Draft | null>(null)
  const [deleting, setDeleting] = useState<{ id: string; filter: string } | null>(null)
  const { cannotUndo } = useSettingsUndo()
  const { busy, failure, setError, run } = useWork()
  const problem = failure && { account, error: failure.error }

  const load = (work: () => Promise<Filters>) =>
    run(async () => {
      setLoaded({ account, value: await work() })
      setEditing(null)
    })
  const reload = () => load(() => call('GET /api/filters', { account: account.id }))
  const change = (work: () => Promise<Filters>) => load(() => cannotUndo(work()))
  const save = (draft: Draft) => {
    const { id, ...rule } = draft
    change(() => (id ? call('PUT /api/filters/:id', { id }, { accountId: account.id, rule }) : call('POST /api/filters', { accountId: account.id, rule })))
  }
  const remove = (id: string) => change(() => call('DELETE /api/filters/:id', { id }, { account: account.id }))
  const deleteButton = (id: string, filter: string) => (
    <Action icon={<Trash2 size={15} />} label={t('Delete filter: {filter}', { filter })} tip={t('Delete')} disabled={busy} onClick={() => setDeleting({ id, filter })} />
  )

  return (
    <section className="account-filters">
      {heading && <h3>{accountName(account)}</h3>}
      {failed(loaded) ? (
        <Problems problems={[{ ...loaded, account }]} onAllowed={reload} />
      ) : (
        <>
          {!loaded.value.rules.length && !loaded.value.foreign.length && !editing && <p className="muted small">{t('No filters yet.')}</p>}
          <ul className="filters">
            {loaded.value.rules.map((r) => (
              <li key={r.id}>
                <span>{described(r, folders)}</span>
                <Action icon={<Pencil size={15} />} label={t('Change filter: {filter}', { filter: described(r, folders) })} tip={t('Change')} disabled={busy} onClick={() => setEditing(r)} />
                {deleteButton(r.id, described(r, folders))}
              </li>
            ))}
            {loaded.value.foreign.map((f) => (
              <li key={f.id}>
                <span>
                  {f.description} <span className="muted small">{madeIn(account)}</span>
                </span>
                {deleteButton(f.id, f.description)}
              </li>
            ))}
          </ul>
          {deleting && (
            <Confirm
              title={t('Delete this filter?')}
              detail={deleting.filter}
              confirm={t('Delete filter')}
              cancel={t('Keep')}
              danger
              onConfirm={() => remove(deleting.id)}
              onClose={() => setDeleting(null)}
            />
          )}
          {problem && <Problems problems={[problem]} onAllowed={() => setError(null)} />}
          {editing ? (
            <FilterForm
              draft={editing}
              can={together([loaded.value])}
              targets={targetsOf(folders)}
              busy={busy}
              label={t('Save filter')}
              onChange={setEditing}
              onSave={() => save(editing)}
              onCancel={() => (setEditing(null), setError(null))}
            />
          ) : (
            <button className="ghost" onClick={onNew}>
              <Plus size={15} /> {t('Add filter…')}
            </button>
          )}
        </>
      )}
    </section>
  )
}

export function FiltersSheet({ accounts, folders, onNew, onClose }: { accounts: Account[]; folders: Record<string, Folders>; onNew: (account: Account) => void; onClose: () => void }) {
  const [loaded] = useEach(accounts, (a) => call('GET /api/filters', { account: a.id }))
  return (
    <Sheet title={accounts.length === 1 ? t('Filters for {account}', { account: accountName(accounts[0]) }) : t('Filters')} onClose={onClose}>
      {!loaded ? (
        <p className="muted">{t('Loading the filters…')}</p>
      ) : (
        loaded.map((each) => (
          <AccountFilters key={each.account.id} account={each.account} start={each} folders={folders[each.account.id] ?? NO_FOLDERS} heading={accounts.length > 1} onNew={() => onNew(each.account)} />
        ))
      )}
      <button className="primary wide" onClick={onClose}>
        {t('Close')}
      </button>
    </Sheet>
  )
}

export function NewFilterSheet({ accounts, all = accounts, folders, searches = [], query: initialQuery, onSaved, onClose }: {
  accounts: Account[]
  all?: Account[]
  folders: Record<string, Folders>
  searches?: SavedSearch[]
  query?: string
  onSaved: (count: number) => void
  onClose: () => void
}) {
  const [loaded, reload] = useEach(accounts, (a) => call('GET /api/filters', { account: a.id }))
  const { cannotUndo } = useSettingsUndo()
  const [start, setStart] = useState(initialQuery ?? '')
  const [edited, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState<{ busy?: boolean; problems?: Problem[] } | null>(null)
  const [done, setDone] = useState<string[]>([])

  const title = titleFor('filter', accounts, all)
  if (!loaded) return <Sheet title={title} onClose={onClose}><p className="muted">{t('Asking the mail servers…')}</p></Sheet>
  const problems = loaded.filter(failed)
  const ready = loaded.flatMap((each) => (failed(each) ? [] : [{ account: each.account, can: each.value }]))
  if (!ready.length) return <Sheet title={title} onClose={onClose}><Problems problems={problems} named={accounts.length > 1} onAllowed={reload} /></Sheet>
  const can = together(ready.map((r) => r.can))
  const { when, then } = can
  const targets = targetsOf(folders[ready[0].account.id] ?? NO_FOLDERS).filter((path) => ready.every((r) => targetsOf(folders[r.account.id] ?? NO_FOLDERS).includes(path)))
  const whole = when.includes('search')
  const fromSearch = start ? filterOf(start, { whole }) : null
  const draft = edited ?? { when: fromSearch?.when ?? {}, then: {} }
  const leftOut = fromSearch ? [...fromSearch.left, ...(Object.keys(fromSearch.when) as (keyof FilterWhen)[]).filter((key) => !when.includes(key)).map((key) => termOf(key, fromSearch.when))] : []
  const startFrom = (query: string) => (setStart(query), setDraft({ ...draft, when: query ? filterOf(query, { whole }).when : {} }))

  async function save() {
    setSaving({ busy: true })
    const results = await Promise.all(
      ready
        .filter((r) => !done.includes(r.account.id))
        .map(({ account }) => call('POST /api/filters', { accountId: account.id, rule: { ...draft, when: onlyOf(draft.when, when) } }).then((): Each<null> => ({ account, value: null }), (e) => problemOf(account, e))),
    )
    const saved = [...done, ...results.filter((r) => !failed(r)).map((r) => r.account.id)]
    setDone(saved)
    const problems = results.filter(failed)
    if (problems.length < results.length) void cannotUndo(Promise.resolve())
    if (!problems.length) {
      onSaved(saved.length)
      return onClose()
    }
    setSaving({ problems })
  }

  return (
    <Sheet title={title} onClose={onClose}>
      {ready.some((r) => r.can.then.length > then.length || r.can.when.length > when.length) && <p className="muted small">{t('It offers what every one of these accounts can do.')}</p>}
      {problems.length > 0 && <Problems problems={problems} named={accounts.length > 1} onAllowed={reload} />}
      {saving?.problems && <Problems problems={saving.problems} named={accounts.length > 1} onAllowed={() => setSaving(null)} />}
      {searches.length > 0 && (
        <label className="stacked">
          <span>{t('Start from a saved search')}</span>
          <Select value={searches.find((s) => s.query === start)?.id ?? ''} onChange={(e) => startFrom(searches.find((s) => s.id === e.target.value)?.query ?? '')}>
            <option value="">{start && !searches.some((s) => s.query === start) ? t('The search “{query}”', { query: start }) : t('None')}</option>
            {searches.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </label>
      )}
      {start && (
        <p className="muted small">
          {leftOut.length
            ? t('From the search “{query}”. A filter can’t be for {terms}, so it leaves that out.', { query: start, terms: leftOut.join(' ') })
            : t('From the search “{query}”.', { query: start })}
        </p>
      )}
      <FilterForm
        draft={draft}
        can={can}
        targets={targets}
        busy={Boolean(saving?.busy)}
        label={ready.length > 1 ? t('Add to {n} accounts', { n: ready.length - done.length }) : t('Add filter')}
        onChange={setDraft}
        onSave={save}
        onCancel={onClose}
      />
    </Sheet>
  )
}
