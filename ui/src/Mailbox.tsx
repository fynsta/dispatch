import { Pencil, Plus, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { accountName, api, query, type Account, type Audience, type AutoReply, type AutoReplyState, type Filter, type Filters, type Folder } from './api'
import { folderName } from './folders'

/*
 * The mailbox's own settings, kept with its mail (see server/mailbox.js): its auto-reply, and the filters that sort new mail.
 * Changing them in Gmail or Outlook needs access signing in for mail does not give; the sheets offer to sign in for it.
 */

const KEEPER = { google: 'Gmail', microsoft: 'Outlook', sieve: 'your mail server', dispatch: 'Dispatch' }

const AUDIENCE: Record<Audience, string> = { all: 'Everyone', contacts: 'Only my contacts', organisation: 'Only my organisation' }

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

/**
 * Signs in again, in the browser, for access to the mailbox's settings, and says when that is done. A work account's
 * organisation may have to approve it first.
 */
export function AllowAccess({ account, onAllowed }: { account: Account; onAllowed: () => void }) {
  const [state, setState] = useState<{ waiting?: string; error?: string }>({})

  useEffect(() => {
    if (!state.waiting) return
    const timer = setInterval(async () => {
      const { status, error } = await api<{ status: string; error?: string }>(`oauth/${state.waiting}`)
      if (status === 'waiting') return
      clearInterval(timer)
      if (status === 'done') onAllowed()
      setState(status === 'done' ? {} : { error: error ?? 'The sign-in did not finish.' })
    }, 1200)
    return () => clearInterval(timer)
  }, [state.waiting])

  async function allow() {
    try {
      const { state: waiting } = await api<{ state: string }>('oauth', { provider: account.kind, email: account.email, settings: true })
      setState({ waiting })
    } catch (e) {
      setState({ error: (e as Error).message })
    }
  }

  const provider = account.kind === 'google' ? 'Google' : 'Microsoft'
  return (
    <div className="allow-access">
      <p className="muted small">
        {provider} asks you once to let Dispatch change this mailbox’s settings.
        {account.kind === 'microsoft' && ' At work or school, your organisation’s admin may have to approve it first.'}
      </p>
      <button type="button" className="primary" onClick={allow} disabled={Boolean(state.waiting)}>
        {state.waiting ? `Waiting for ${provider}…` : `Allow in ${provider}`}
      </button>
      {state.error && <p className="error small">{state.error}</p>}
    </div>
  )
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="scrim" onMouseDown={onClose}>
      <div className="sheet writing mailbox" onMouseDown={(e) => e.stopPropagation()}>
        <button className="icon close" onClick={onClose} title="Close  Esc">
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

/** The account's auto-reply, saved where its host keeps it. */
export function AutoReplySheet({ account, onSaved, onClose }: { account: Account; onSaved: (reply: AutoReply) => void; onClose: () => void }) {
  const [loaded, , reload] = useLoaded<AutoReplyState>(`autoreply?${query({ account: account.id })}`)
  const [reply, setReply] = useState<AutoReply | null>(null)
  const [saving, setSaving] = useState<{ error?: string; access?: Account['kind'] } | null>(null)

  useEffect(() => {
    if (loaded.state === 'ready') setReply(loaded.value?.value ?? EMPTY)
  }, [loaded])

  const set = (change: Partial<AutoReply>) => setReply((r) => ({ ...(r ?? EMPTY), ...change }))

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!reply) return
    setSaving({})
    try {
      const state = await api<AutoReplyState>('autoreply', { accountId: account.id, ...reply }, 'PUT')
      onSaved(state?.value ?? reply)
      onClose()
    } catch (e) {
      setSaving({ error: (e as Error).message, access: (e as { access?: Account['kind'] }).access })
    }
  }

  const title = `Auto-reply for ${accountName(account)}`
  if (loaded.state === 'loading') return <Sheet title={title} onClose={onClose}><p className="muted">Asking {account.kind === 'password' ? 'the mail server' : account.kind === 'google' ? 'Gmail' : 'Outlook'}…</p></Sheet>
  if (loaded.state === 'failed') return <Sheet title={title} onClose={onClose}><Failed account={account} loaded={loaded} onAllowed={reload} /></Sheet>
  const can = loaded.value
  if (!can) {
    return (
      <Sheet title={title} onClose={onClose}>
        <p className="muted">This mail server doesn’t let apps set an auto-reply. Its website may have one.</p>
      </Sheet>
    )
  }
  if (!reply) return null
  return (
    <Sheet title={title} onClose={onClose}>
      <p className="muted small">{KEEPER[can.where].replace(/^./, (c) => c.toUpperCase())} sends it, also while Dispatch is closed and from your other mail apps. Each sender gets it once in a few days.</p>
      <form onSubmit={save}>
        <label className="check">
          <input type="checkbox" checked={reply.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
          <span>Send an auto-reply</span>
        </label>
        <fieldset disabled={!reply.enabled}>
          {can.where !== 'microsoft' && (
            <label className="stacked">
              <span>Subject</span>
              <input value={reply.subject} onChange={(e) => set({ subject: e.target.value })} placeholder="The subject of the message it answers" />
            </label>
          )}
          <label className="stacked">
            <span>Message</span>
            <textarea rows={6} value={reply.text} onChange={(e) => set({ text: e.target.value })} placeholder="I’m away until Monday and will answer then." />
          </label>
          {can.schedule && (
            <div className="dates">
              <label className="stacked">
                <span>From</span>
                <input type="date" value={reply.start ?? ''} onChange={(e) => set({ start: e.target.value || null })} />
              </label>
              <label className="stacked">
                <span>Until</span>
                <input type="date" value={reply.end ?? ''} min={reply.start ?? undefined} onChange={(e) => set({ end: e.target.value || null })} />
              </label>
            </div>
          )}
          {can.audiences.length > 1 && (
            <div className="stacked" role="radiogroup" aria-labelledby="audience">
              <span id="audience">Who gets it</span>
              {can.audiences.map((a) => (
                <label key={a} className="check">
                  <input type="radio" name="audience" checked={reply.audience === a} onChange={() => set({ audience: a })} />
                  <span>{AUDIENCE[a]}</span>
                </label>
              ))}
            </div>
          )}
        </fieldset>
        {saving?.error && <p className="error small">{saving.error}</p>}
        {saving?.access && <AllowAccess account={account} onAllowed={() => setSaving(null)} />}
        <button className="primary wide" type="submit" disabled={Boolean(saving && !saving.error)}>
          Save
        </button>
      </form>
    </Sheet>
  )
}

/** A filter in words. */
export function describeFilter({ when, then }: Pick<Filter, 'when' | 'then'>, folders: Folder[] = []) {
  const which = [
    when.from && `from ${when.from}`,
    when.to && `to ${when.to}`,
    when.subject && `subject “${when.subject}”`,
    when.words && `with “${when.words}”`,
    when.attachment && 'with attachments',
  ].filter(Boolean)
  const folder = then.folder && folders.find((f) => f.path === then.folder)
  const does = [
    then.folder && `move to ${folder ? folderName(folder) : then.folder}`,
    then.archive && 'archive',
    then.trash && 'delete',
    then.read && 'mark read',
    then.star && 'star',
  ].filter(Boolean)
  return `Mail ${which.join(', ')} → ${does.join(', ')}`
}

const WHERE = {
  google: 'Gmail keeps them and sorts new mail with them, whether Dispatch is open or not.',
  microsoft: 'Outlook keeps them as inbox rules and sorts new mail with them, whether Dispatch is open or not.',
  sieve: 'Your mail server keeps them and sorts new mail with them, whether Dispatch is open or not.',
  dispatch: 'Your mail server keeps no filters, so Dispatch runs them: on new mail while it is open, and on what came while it was closed when it next starts.',
}

const WHEN_FIELDS = [
  { key: 'from', label: 'From', placeholder: 'anna@example.com or example.com' },
  { key: 'to', label: 'To or Cc', placeholder: 'team@example.com' },
  { key: 'subject', label: 'Subject has', placeholder: 'Invoice' },
  { key: 'words', label: 'Has the words', placeholder: 'unsubscribe' },
] as const

const THEN_CHECKS = [
  { key: 'archive', label: 'Archive it' },
  { key: 'read', label: 'Mark it read' },
  { key: 'star', label: 'Star it' },
  { key: 'trash', label: 'Delete it' },
] as const

/** The account's filters, kept where its host keeps them; each change goes there at once. */
export function FiltersSheet({ account, folders, onClose }: { account: Account; folders: Folder[]; onClose: () => void }) {
  const [loaded, setLoaded, reload] = useLoaded<Filters>(`filters?${query({ account: account.id })}`)
  const [editing, setEditing] = useState<(Pick<Filter, 'when' | 'then'> & { id?: string }) | null>(null)
  const [problem, setProblem] = useState<{ error: string; access?: Account['kind'] } | null>(null)
  const [busy, setBusy] = useState(false)

  async function change(work: () => Promise<Filters>) {
    setBusy(true)
    setProblem(null)
    try {
      setLoaded({ state: 'ready', value: await work() })
      setEditing(null)
    } catch (e) {
      setProblem({ error: (e as Error).message, access: (e as { access?: Account['kind'] }).access })
    } finally {
      setBusy(false)
    }
  }

  const save = (e: FormEvent) => {
    e.preventDefault()
    if (!editing) return
    const { id, ...rule } = editing
    change(() => (id ? api<Filters>(`filters/${encodeURIComponent(id)}`, { accountId: account.id, rule }, 'PUT') : api<Filters>('filters', { accountId: account.id, rule })))
  }
  const remove = (id: string) => change(() => api<Filters>(`filters/${encodeURIComponent(id)}?${query({ account: account.id })}`, undefined, 'DELETE'))

  const title = `Filters for ${accountName(account)}`
  if (loaded.state === 'loading') return <Sheet title={title} onClose={onClose}><p className="muted">Loading the filters…</p></Sheet>
  if (loaded.state === 'failed') return <Sheet title={title} onClose={onClose}><Failed account={account} loaded={loaded} onAllowed={reload} /></Sheet>
  const can = loaded.value
  // Mail moves to a folder of the user's own, or to Archive or Trash, which have checkboxes of their own.
  const targets = folders.filter((f) => !f.role || f.role === 'snoozed')
  const setWhen = (change: Partial<Filter['when']>) => setEditing((e) => e && { ...e, when: { ...e.when, ...change } })
  const setThen = (change: Partial<Filter['then']>) => setEditing((e) => e && { ...e, then: { ...e.then, ...change } })

  return (
    <Sheet title={title} onClose={onClose}>
      <p className="muted small">{WHERE[can.where]}</p>
      {!can.rules.length && !can.foreign.length && !editing && <p className="muted">No filters yet.</p>}
      <ul className="filters">
        {can.rules.map((r) => (
          <li key={r.id}>
            <span>{describeFilter(r, folders)}</span>
            <button className="icon" title="Change" aria-label={`Change filter: ${describeFilter(r, folders)}`} disabled={busy} onClick={() => setEditing(r)}>
              <Pencil size={15} />
            </button>
            <button className="icon" title="Delete" aria-label={`Delete filter: ${describeFilter(r, folders)}`} disabled={busy} onClick={() => remove(r.id)}>
              <Trash2 size={15} />
            </button>
          </li>
        ))}
        {can.foreign.map((f) => (
          <li key={f.id}>
            <span>
              {f.description} <span className="muted small">made in {KEEPER[can.where]}</span>
            </span>
            <button className="icon" title="Delete" aria-label={`Delete filter: ${f.description}`} disabled={busy} onClick={() => remove(f.id)}>
              <Trash2 size={15} />
            </button>
          </li>
        ))}
      </ul>
      {problem && <p className="error small">{problem.error}</p>}
      {problem?.access && <AllowAccess account={account} onAllowed={() => setProblem(null)} />}
      {editing ? (
        <form className="filter-edit" onSubmit={save}>
          <h3>Mail that is</h3>
          {WHEN_FIELDS.filter((f) => can.when.includes(f.key)).map((f) => (
            <label key={f.key} className="stacked">
              <span>{f.label}</span>
              <input value={editing.when[f.key] ?? ''} onChange={(e) => setWhen({ [f.key]: e.target.value })} placeholder={f.placeholder} spellCheck={false} />
            </label>
          ))}
          {can.when.includes('attachment') && (
            <label className="check">
              <input type="checkbox" checked={Boolean(editing.when.attachment)} onChange={(e) => setWhen({ attachment: e.target.checked })} />
              <span>Has attachments</span>
            </label>
          )}
          <h3>Then</h3>
          {can.then.includes('folder') && (
            <label className="stacked">
              <span>Move it to</span>
              <select value={editing.then.folder ?? ''} onChange={(e) => setThen({ folder: e.target.value || undefined })} disabled={editing.then.trash}>
                <option value="">Leave it where it is</option>
                {targets.map((f) => (
                  <option key={f.path} value={f.path}>
                    {f.path}
                  </option>
                ))}
              </select>
            </label>
          )}
          {THEN_CHECKS.filter((c) => can.then.includes(c.key)).map((c) => (
            <label key={c.key} className="check">
              <input
                type="checkbox"
                checked={Boolean(editing.then[c.key])}
                disabled={c.key === 'archive' && Boolean(editing.then.folder || editing.then.trash)}
                onChange={(e) => setThen({ [c.key]: e.target.checked })}
              />
              <span>{c.label}</span>
            </label>
          ))}
          <div className="buttons">
            <button type="button" className="ghost" onClick={() => (setEditing(null), setProblem(null))}>
              Cancel
            </button>
            <button type="submit" className="primary" disabled={busy}>
              {editing.id ? 'Save filter' : 'Add filter'}
            </button>
          </div>
        </form>
      ) : (
        <button className="ghost" onClick={() => setEditing({ when: {}, then: {} })}>
          <Plus size={15} /> Add filter
        </button>
      )}
      {!editing && (
        <button className="primary wide" onClick={onClose}>
          Done
        </button>
      )}
    </Sheet>
  )
}
