import { Pencil, Plus, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { accountName, api, query, type Account, type Audience, type AutoReply, type AutoReplyState, type Filter, type FilterThen, type FilterWhen, type Filters, type Folder, type SavedSearch } from './api'
import { AllowAccess } from './Access'
import { folderName } from './folders'
import { phrase, t } from './i18n'
import { whenOf } from './searches'

/*
 * The mailbox's own settings, kept with its mail (see server/mailbox.js): its auto-reply, and the filters that sort new mail.
 * Each sheet works for one account or several at once: what it offers is what all of them can do, and saving goes to each.
 * Signing in to Gmail or Outlook allows changing them; an account that may not offers to sign in again (see Access.tsx).
 */

const KEEPER = { google: 'Gmail', microsoft: 'Outlook', sieve: 'your mail server', dispatch: 'Dispatch' }

/** Where a filter made elsewhere was made, in words. */
const madeIn = (where: keyof typeof KEEPER) => (where === 'sieve' ? t('made on your mail server') : t('made in {app}', { app: KEEPER[where] }))

const AUDIENCE: Record<Audience, string> = { all: phrase('Everyone'), contacts: phrase('Only my contacts'), organisation: phrase('Only my organisation') }

type Loaded<T> = { state: 'loading' } | { state: 'ready'; value: T } | { state: 'failed'; error: string; access?: Account['kind'] }

/** What `path` answers, loaded again by `reload`. */
function useLoaded<T>(path: string) {
  const [loaded, setLoaded] = useState<Loaded<T>>({ state: 'loading' })
  const reload = useCallback(() => {
    api<T>(path)
      .then((value) => setLoaded({ state: 'ready', value }))
      .catch((e) => setLoaded({ state: 'failed', error: e.message, access: e.access }))
  }, [path])
  useEffect(reload, [reload])
  return [loaded, setLoaded, reload] as const
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="scrim" onMouseDown={onClose}>
      <div className="sheet writing mailbox" onMouseDown={(e) => e.stopPropagation()}>
        <button className="icon close" onClick={onClose} title={t('Close  Esc')}>
          <X size={16} />
        </button>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  )
}

/** Why a sheet cannot show what the host has: it failed, or the provider asks for access first. */
function Failed({ account, loaded, onAllowed }: { account: Account; loaded: Extract<Loaded<unknown>, { state: 'failed' }>; onAllowed: () => void }) {
  return (
    <>
      <p className="error small">{loaded.error}</p>
      {loaded.access && <AllowAccess account={account} onAllowed={onAllowed} />}
    </>
  )
}

const EMPTY: AutoReply = { enabled: false, subject: '', text: '', start: null, end: null, audience: 'all' }

/** What one account answered, or why it could not. */
type Each<T> = { account: Account } & ({ value: T } | { error: string; access?: Account['kind'] })
const failed = <T,>(each: Each<T>): each is Extract<Each<T>, { error: string }> => 'error' in each
const problemOf = (account: Account, e: unknown): Each<never> => ({ account, error: (e as Error).message, access: (e as { access?: Account['kind'] }).access })

/** What `path(account)` answers for each of `accounts`, loaded again by `reload`. */
function useEach<T>(accounts: Account[], path: (account: Account) => string) {
  const [loaded, setLoaded] = useState<Each<T>[] | null>(null)
  const ids = accounts.map((a) => a.id).join(' ')
  const reload = useCallback(() => {
    Promise.all(accounts.map((account) => api<T>(path(account)).then((value): Each<T> => ({ account, value }), (e) => problemOf(account, e)))).then(setLoaded)
  }, [ids])
  useEffect(reload, [reload])
  return [loaded, reload] as const
}

/** Several accounts' problems, each with a way to sign in for access where that is what is missing. */
function Problems({ problems, onAllowed }: { problems: Extract<Each<unknown>, { error: string }>[]; onAllowed: () => void }) {
  const many = problems.length > 1 || problems.some((p) => p.account)
  return (
    <>
      {problems.map((p) => (
        <div key={p.account.id}>
          <p className="error small">{many ? `${accountName(p.account)}: ${p.error}` : p.error}</p>
          {p.access && <AllowAccess account={p.account} onAllowed={onAllowed} />}
        </div>
      ))}
    </>
  )
}

/** What a sheet for these accounts is called: "New filter for Studio", "for 2 accounts", "for all accounts". */
export function titleFor(what: 'autoreply' | 'filter', accounts: Account[], all: Account[]) {
  const vars = { account: accounts.length === 1 ? accountName(accounts[0]) : '', n: accounts.length }
  const which = accounts.length === 1 ? 'one' : accounts.length === all.length ? 'all' : 'some'
  if (what === 'autoreply')
    return which === 'one' ? t('Auto-reply for {account}', vars) : which === 'all' ? t('Auto-reply for all accounts') : t('Auto-reply for {n} accounts', vars)
  return which === 'one' ? t('New filter for {account}', vars) : which === 'all' ? t('New filter for all accounts') : t('New filter for {n} accounts', vars)
}

/**
 * The auto-reply of one account or several, saved where each one's host keeps it. With several, it shows the first one's
 * and offers what all of them can do; an account whose host takes none is left out, and the sheet says so.
 */
export function AutoReplySheet({ accounts, all = accounts, onSaved, onClose }: { accounts: Account[]; all?: Account[]; onSaved: (reply: AutoReply, count: number) => void; onClose: () => void }) {
  const [loaded, reload] = useEach<AutoReplyState>(accounts, (a) => `autoreply?${query({ account: a.id })}`)
  const [reply, setReply] = useState<AutoReply | null>(null)
  const [saving, setSaving] = useState<{ busy?: boolean; problems?: Extract<Each<unknown>, { error: string }>[] } | null>(null)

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
      usable.map(({ account }) => api<AutoReplyState>('autoreply', { accountId: account.id, ...reply }, 'PUT').then((): Each<null> => ({ account, value: null }), (e) => problemOf(account, e))),
    )
    const problems = results.filter(failed)
    if (!problems.length) {
      onSaved(reply, usable.length)
      return onClose()
    }
    setSaving({ problems })
  }

  const title = titleFor('autoreply', accounts, all)
  if (!loaded || !reply) return <Sheet title={title} onClose={onClose}><p className="muted">{t('Asking the mail servers…')}</p></Sheet>
  const problems = loaded.filter(failed)
  const without = loaded.filter((each) => !failed(each) && !each.value).map((each) => each.account)
  if (!usable.length) {
    return (
      <Sheet title={title} onClose={onClose}>
        {problems.length > 0 && <Problems problems={problems} onAllowed={reload} />}
        {without.length > 0 && <p className="muted">{without.length === 1 && accounts.length === 1 && without[0].via
              ? t('Microsoft doesn’t let apps set a shared mailbox’s auto-reply. Outlook on the web does, with the mailbox opened there.')
              : without.length === 1 && accounts.length === 1
              ? t('This mail server doesn’t let apps set an auto-reply. Its website may have one.')
              : t('{accounts}: the mail server doesn’t let apps set an auto-reply.', { accounts: without.map(accountName).join(', ') })}</p>}
      </Sheet>
    )
  }
  // What every account it goes to can do.
  const audiences = (['all', 'contacts', 'organisation'] as Audience[]).filter((a) => usable.every((u) => u.state.audiences.includes(a)))
  const schedule = usable.every((u) => u.state.schedule)
  const subject = usable.some((u) => u.state.where !== 'microsoft')
  const keepers = [...new Set(usable.map((u) => u.state.where))]
  return (
    <Sheet title={title} onClose={onClose}>
      <p className="muted small">
        {keepers.length > 1
          ? t('Each account’s mail server sends it, even with Dispatch closed. Each sender gets it once in a few days.')
          : keepers[0] === 'sieve'
            ? t('Your mail server sends it, even with Dispatch closed. Each sender gets it once in a few days.')
            : t('{app} sends it, even with Dispatch closed. Each sender gets it once in a few days.', { app: KEEPER[keepers[0]] })}
      </p>
      {without.length > 0 && <p className="muted small">{t('Not for {accounts}: the mail server doesn’t let apps set an auto-reply.', { accounts: without.map(accountName).join(', ') })}</p>}
      {problems.length > 0 && <Problems problems={problems} onAllowed={reload} />}
      <form onSubmit={save}>
        <label className="check">
          <input type="checkbox" checked={reply.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
          <span>{t('Send an auto-reply')}</span>
        </label>
        <fieldset disabled={!reply.enabled}>
          {subject && (
            <label className="stacked">
              <span>{t('Subject')}</span>
              <input value={reply.subject} onChange={(e) => set({ subject: e.target.value })} placeholder={t('The subject of the message it answers')} />
            </label>
          )}
          <label className="stacked">
            <span>{t('Message')}</span>
            <textarea rows={6} value={reply.text} onChange={(e) => set({ text: e.target.value })} placeholder={t('I’m away until Monday and will answer then.')} />
          </label>
          {schedule && (
            <div className="dates">
              <label className="stacked">
                <span>{t('From')}</span>
                <input type="date" value={reply.start ?? ''} onChange={(e) => set({ start: e.target.value || null })} />
              </label>
              <label className="stacked">
                <span>{t('Until')}</span>
                <input type="date" value={reply.end ?? ''} min={reply.start ?? undefined} onChange={(e) => set({ end: e.target.value || null })} />
              </label>
            </div>
          )}
          {audiences.length > 1 && (
            <div className="stacked" role="radiogroup" aria-labelledby="audience">
              <span id="audience">{t('Who gets it')}</span>
              {audiences.map((a) => (
                <label key={a} className="check">
                  <input type="radio" name="audience" checked={reply.audience === a} onChange={() => set({ audience: a })} />
                  <span>{t(AUDIENCE[a])}</span>
                </label>
              ))}
            </div>
          )}
        </fieldset>
        {saving?.problems && <Problems problems={saving.problems} onAllowed={() => setSaving(null)} />}
        <button className="primary wide" type="submit" disabled={Boolean(saving?.busy)}>
          {usable.length > 1 ? t('Save for {n} accounts', { n: usable.length }) : t('Save')}
        </button>
      </form>
    </Sheet>
  )
}

/** A filter in words. */
export function describeFilter({ when, then }: Pick<Filter, 'when' | 'then'>, folders: Folder[] = []) {
  const which = [
    when.from && t('from {who}', { who: when.from }),
    when.sender && t('from {who} only', { who: when.sender }),
    when.to && t('to {who}', { who: when.to }),
    when.subject && t('subject “{words}”', { words: when.subject }),
    when.words && t('with “{words}”', { words: when.words }),
    when.attachment && t('with attachments'),
  ].filter(Boolean)
  const folder = then.folder && folders.find((f) => f.path === then.folder)
  const does = [
    then.folder && t('move to {folder}', { folder: folder ? folderName(folder) : then.folder }),
    then.archive && t('archive'),
    then.trash && t('delete'),
    then.read && t('mark read'),
    then.star && t('star'),
  ].filter(Boolean)
  return t('Mail {which} → {does}', { which: which.join(', '), does: does.join(', ') })
}

const WHERE = {
  google: phrase('Gmail keeps them and sorts new mail with them, whether Dispatch is open or not.'),
  microsoft: phrase('Outlook keeps them as inbox rules and sorts new mail with them, whether Dispatch is open or not.'),
  sieve: phrase('Your mail server keeps them and sorts new mail with them, whether Dispatch is open or not.'),
  dispatch: phrase('Your mail server keeps no filters, so Dispatch runs them on new mail, and at start on what came while it was closed.'),
}

const WHEN_FIELDS = [
  { key: 'from', label: phrase('From'), placeholder: phrase('anna@example.com or example.com') },
  { key: 'to', label: phrase('To or Cc'), placeholder: phrase('team@example.com') },
  { key: 'subject', label: phrase('Subject has'), placeholder: phrase('Invoice') },
  { key: 'words', label: phrase('Has the words'), placeholder: phrase('unsubscribe') },
] as const

const THEN_CHECKS = [
  { key: 'archive', label: phrase('Archive it') },
  { key: 'read', label: phrase('Mark it read') },
  { key: 'star', label: phrase('Star it') },
  { key: 'trash', label: phrase('Delete it') },
] as const

type Draft = Pick<Filter, 'when' | 'then'> & { id?: string }

/** Of `when`, only the fields `can` has. */
const onlyOf = (when: FilterWhen, can: (keyof FilterWhen)[]): FilterWhen => Object.fromEntries(Object.entries(when).filter(([key]) => can.includes(key as keyof FilterWhen)))
/** A field of a filter as the term of a search that would find it. */
const termOf = (key: keyof FilterWhen, when: FilterWhen) => (key === 'attachment' ? 'has:attachment' : key === 'words' ? String(when.words) : `${key}:${when[key]}`)

// Mail moves to a folder of the user's own, or to Archive or Trash, which have checkboxes of their own.
const targetsOf = (folders: Folder[]) => folders.filter((f) => !f.role || f.role === 'snoozed').map((f) => f.path)

/** What a filter is for and what it does, with the fields `when` and `then` the hosts have, and folders to move to. */
function FilterForm({ draft, when, then, targets, busy, label, onChange, onSave, onCancel }: {
  draft: Draft
  when: (keyof FilterWhen)[]
  then: (keyof FilterThen)[]
  targets: string[]
  busy: boolean
  label: string
  onChange: (draft: Draft) => void
  onSave: () => void
  onCancel: () => void
}) {
  const setWhen = (change: Partial<FilterWhen>) => onChange({ ...draft, when: { ...draft.when, ...change } })
  const setThen = (change: Partial<FilterThen>) => onChange({ ...draft, then: { ...draft.then, ...change } })
  return (
    <form className="filter-edit" onSubmit={(e) => (e.preventDefault(), onSave())}>
      <h3>{t('Mail that is')}</h3>
      {WHEN_FIELDS.filter((f) => when.includes(f.key)).map((f) => (
        <label key={f.key} className="stacked">
          <span>{t(f.label)}</span>
          <input value={draft.when[f.key] ?? ''} onChange={(e) => setWhen({ [f.key]: e.target.value })} placeholder={t(f.placeholder)} spellCheck={false} />
        </label>
      ))}
      {when.includes('attachment') && (
        <label className="check">
          <input type="checkbox" checked={Boolean(draft.when.attachment)} onChange={(e) => setWhen({ attachment: e.target.checked })} />
          <span>{t('Has attachments')}</span>
        </label>
      )}
      <h3>{t('Then')}</h3>
      {then.includes('folder') && (
        <label className="stacked">
          <span>{t('Move it to')}</span>
          <select value={draft.then.folder ?? ''} onChange={(e) => setThen({ folder: e.target.value || undefined })} disabled={draft.then.trash}>
            <option value="">{t('Leave it where it is')}</option>
            {targets.map((path) => (
              <option key={path} value={path}>
                {path}
              </option>
            ))}
          </select>
        </label>
      )}
      {THEN_CHECKS.filter((c) => then.includes(c.key)).map((c) => (
        <label key={c.key} className="check">
          <input
            type="checkbox"
            checked={Boolean(draft.then[c.key])}
            disabled={c.key === 'archive' && Boolean(draft.then.folder || draft.then.trash)}
            onChange={(e) => setThen({ [c.key]: e.target.checked })}
          />
          <span>{t(c.label)}</span>
        </label>
      ))}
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

/** One account's filters in the Filters sheet: kept where its host keeps them, each change going there at once. */
function AccountFilters({ account, start, folders, heading, onNew }: { account: Account; start: Each<Filters>; folders: Folder[]; heading: boolean; onNew: () => void }) {
  const [loaded, setLoaded] = useState(start)
  const [editing, setEditing] = useState<Draft | null>(null)
  const [problem, setProblem] = useState<Extract<Each<unknown>, { error: string }> | null>(null)
  const [busy, setBusy] = useState(false)

  async function change(work: () => Promise<Filters>) {
    setBusy(true)
    setProblem(null)
    try {
      setLoaded({ account, value: await work() })
      setEditing(null)
    } catch (e) {
      setProblem(problemOf(account, e) as Extract<Each<unknown>, { error: string }>)
    } finally {
      setBusy(false)
    }
  }
  const reload = () => change(() => api<Filters>(`filters?${query({ account: account.id })}`))
  const save = (draft: Draft) => {
    const { id, ...rule } = draft
    change(() => (id ? api<Filters>(`filters/${encodeURIComponent(id)}`, { accountId: account.id, rule }, 'PUT') : api<Filters>('filters', { accountId: account.id, rule })))
  }
  const remove = (id: string) => change(() => api<Filters>(`filters/${encodeURIComponent(id)}?${query({ account: account.id })}`, undefined, 'DELETE'))

  return (
    <section className="account-filters">
      {heading && <h3>{accountName(account)}</h3>}
      {failed(loaded) ? (
        <Problems problems={[{ ...loaded, account }]} onAllowed={reload} />
      ) : (
        <>
          <p className="muted small">{t(WHERE[loaded.value.where])}</p>
          {!loaded.value.rules.length && !loaded.value.foreign.length && !editing && <p className="muted small">{t('No filters yet.')}</p>}
          <ul className="filters">
            {loaded.value.rules.map((r) => (
              <li key={r.id}>
                <span>{describeFilter(r, folders)}</span>
                <button className="icon" title={t('Change')} aria-label={t('Change filter: {filter}', { filter: describeFilter(r, folders) })} disabled={busy} onClick={() => setEditing(r)}>
                  <Pencil size={15} />
                </button>
                <button className="icon" title={t('Delete')} aria-label={t('Delete filter: {filter}', { filter: describeFilter(r, folders) })} disabled={busy} onClick={() => remove(r.id)}>
                  <Trash2 size={15} />
                </button>
              </li>
            ))}
            {loaded.value.foreign.map((f) => (
              <li key={f.id}>
                <span>
                  {f.description} <span className="muted small">{madeIn(loaded.value.where)}</span>
                </span>
                <button className="icon" title={t('Delete')} aria-label={t('Delete filter: {filter}', { filter: f.description })} disabled={busy} onClick={() => remove(f.id)}>
                  <Trash2 size={15} />
                </button>
              </li>
            ))}
          </ul>
          {problem && <Problems problems={[problem]} onAllowed={() => setProblem(null)} />}
          {editing ? (
            <FilterForm
              draft={editing}
              when={loaded.value.when}
              then={loaded.value.then}
              targets={targetsOf(folders)}
              busy={busy}
              label={t('Save filter')}
              onChange={setEditing}
              onSave={() => save(editing)}
              onCancel={() => (setEditing(null), setProblem(null))}
            />
          ) : (
            <button className="ghost" onClick={onNew}>
              <Plus size={15} /> {t('Add filter')}
            </button>
          )}
        </>
      )}
    </section>
  )
}

/** ⌘K → Filters: every account's filters, or one account's, to change or delete; adding one goes through `onNew`. */
export function FiltersSheet({ accounts, folders, onNew, onClose }: { accounts: Account[]; folders: Record<string, Folder[]>; onNew: (account: Account) => void; onClose: () => void }) {
  const [loaded] = useEach<Filters>(accounts, (a) => `filters?${query({ account: a.id })}`)
  return (
    <Sheet title={accounts.length === 1 ? t('Filters for {account}', { account: accountName(accounts[0]) }) : t('Filters')} onClose={onClose}>
      {!loaded ? (
        <p className="muted">{t('Loading the filters…')}</p>
      ) : (
        loaded.map((each) => (
          <AccountFilters key={each.account.id} account={each.account} start={each} folders={folders[each.account.id] ?? []} heading={accounts.length > 1} onNew={() => onNew(each.account)} />
        ))
      )}
      <button className="primary wide" onClick={onClose}>
        {t('Close')}
      </button>
    </Sheet>
  )
}

/**
 * ⌘K → New filter: one filter for one account or several, with what all their hosts can do and the folders all of them
 * have, saved to each. Says which ones it could not be saved to, and why. It can start from a search, the one shown or
 * a saved one picked at its top, for what of it a filter can be for, saying what it leaves out.
 */
export function NewFilterSheet({ accounts, all = accounts, folders, searches = [], query: from, onSaved, onClose }: {
  accounts: Account[]
  all?: Account[]
  folders: Record<string, Folder[]>
  searches?: SavedSearch[]
  /** The search the filter starts from. */
  query?: string
  onSaved: (count: number) => void
  onClose: () => void
}) {
  const [loaded, reload] = useEach<Filters>(accounts, (a) => `filters?${query({ account: a.id })}`)
  const [start, setStart] = useState(from ?? '')
  const [draft, setDraft] = useState<Draft>(() => ({ when: from ? whenOf(from).when : {}, then: {} }))
  const [saving, setSaving] = useState<{ busy?: boolean; problems?: Extract<Each<unknown>, { error: string }>[] } | null>(null)
  // Accounts it was saved to already, which trying again leaves out.
  const [done, setDone] = useState<string[]>([])

  const title = titleFor('filter', accounts, all)
  if (!loaded) return <Sheet title={title} onClose={onClose}><p className="muted">{t('Asking the mail servers…')}</p></Sheet>
  const problems = loaded.filter(failed)
  const ready = loaded.flatMap((each) => (failed(each) ? [] : [{ account: each.account, can: each.value }]))
  if (!ready.length) return <Sheet title={title} onClose={onClose}><Problems problems={problems} onAllowed={reload} /></Sheet>
  const when = ready[0].can.when.filter((w) => ready.every((r) => r.can.when.includes(w)))
  const then = ready[0].can.then.filter((x) => ready.every((r) => r.can.then.includes(x)))
  const targets = targetsOf(folders[ready[0].account.id] ?? []).filter((path) => ready.every((r) => targetsOf(folders[r.account.id] ?? []).includes(path)))
  const keepers = [...new Set(ready.map((r) => r.can.where))]
  // What of the search the filter can't be for: terms no filter has, and fields these hosts' filters don't.
  const fromSearch = start ? whenOf(start) : null
  const left = fromSearch ? [...fromSearch.left, ...(Object.keys(fromSearch.when) as (keyof FilterWhen)[]).filter((key) => !when.includes(key)).map((key) => termOf(key, fromSearch.when))] : []
  const startFrom = (query: string) => (setStart(query), setDraft({ ...draft, when: query ? whenOf(query).when : {} }))

  async function save() {
    setSaving({ busy: true })
    const results = await Promise.all(
      ready
        .filter((r) => !done.includes(r.account.id))
        .map(({ account }) => api<Filters>('filters', { accountId: account.id, rule: { ...draft, when: onlyOf(draft.when, when) } }).then((): Each<null> => ({ account, value: null }), (e) => problemOf(account, e))),
    )
    const saved = [...done, ...results.filter((r) => !failed(r)).map((r) => r.account.id)]
    setDone(saved)
    const problems = results.filter(failed)
    if (!problems.length) {
      onSaved(saved.length)
      return onClose()
    }
    setSaving({ problems })
  }

  return (
    <Sheet title={title} onClose={onClose}>
      <p className="muted small">{keepers.length === 1 ? t(WHERE[keepers[0]]) : t('Each account’s mail server keeps it where it can, else Dispatch runs it.')}</p>
      {ready.length > 1 && then.length < THEN_CHECKS.length + 1 && <p className="muted small">{t('It offers what every one of these accounts can do.')}</p>}
      {problems.length > 0 && <Problems problems={problems} onAllowed={reload} />}
      {saving?.problems && <Problems problems={saving.problems} onAllowed={() => setSaving(null)} />}
      {searches.length > 0 && (
        <label className="stacked">
          <span>{t('Start from a saved search')}</span>
          <select value={searches.find((s) => s.query === start)?.id ?? ''} onChange={(e) => startFrom(searches.find((s) => s.id === e.target.value)?.query ?? '')}>
            <option value="">{start && !searches.some((s) => s.query === start) ? t('The search “{query}”', { query: start }) : t('None')}</option>
            {searches.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {start && (
        <p className="muted small">
          {left.length
            ? t('From the search “{query}”. A filter can’t be for {terms}, so it leaves that out.', { query: start, terms: left.join(' ') })
            : t('From the search “{query}”.', { query: start })}
        </p>
      )}
      <FilterForm
        draft={draft}
        when={when}
        then={then}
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
