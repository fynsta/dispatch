import { BookUser, Building2, CircleAlert, Plus, RotateCw, Trash2, X } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { AllowAccess } from './Access'
import { api, type Account, type AccountContacts, type AddressBook } from './api'
import { t, tn } from './i18n'
import { shortDate } from './MessageList'

type Adding = { kind: 'carddav' | 'ldap'; url: string; username: string; password: string; base: string; account?: string }

const blank = (kind: Adding['kind'], account?: string): Adding => ({ kind, url: '', username: '', password: '', base: '', account })

/**
 * The address books: first the contacts Google and Microsoft accounts come with, to read again or allow, then those added
 * beside them: CardDAV ones, as iCloud, Fastmail and Nextcloud keep contacts, whose people
 * join People, the person panel and the suggestions as saved contacts; and company LDAP directories, searched as a name is
 * typed. Each to read again or remove; IMAP accounts' own contacts found with their sign-in, as their calendars are.
 */
export function AddressBookSettings({ accounts, onChanged, onClose }: { accounts: Account[]; onChanged: () => void; onClose: () => void }) {
  const [books, setBooks] = useState<AddressBook[] | null>(null)
  const [own, setOwn] = useState<AccountContacts[]>([])
  // The account whose contacts are being allowed, by signing in to Google or Microsoft again.
  const [allowing, setAllowing] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)
  // The form open: a new CardDAV book or LDAP directory, or the server asked for of an account's contacts.
  const [adding, setAdding] = useState<Adding | null>(null)

  const reload = () =>
    // The accounts' contacts failing to answer leaves the address books to show.
    Promise.all([api<AddressBook[]>('address-books'), api<AccountContacts[]>('account-contacts').catch(() => [])])
      .then(([books, own]) => (setBooks(books), setOwn(own)))
      .catch((e) => setError(e.message))
  useEffect(() => {
    reload()
  }, [])

  async function run(id: string, work: () => Promise<unknown>) {
    setBusy(id)
    setError(null)
    try {
      await work()
      await reload()
      onChanged()
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    } finally {
      setBusy(null)
    }
  }

  const add = (form: Adding) => run(form.account ?? 'adding', () => api('address-books', form)).then((done) => done && setAdding(null))
  // An account's own contacts are looked for where its host keeps them; only when they can't be found is the server asked for.
  const findFor = (account: Account) =>
    run(account.id, () => api('address-books', { kind: 'carddav', account: account.id })).then((done) => !done && setAdding(blank('carddav', account.id)))

  function submit(e: FormEvent) {
    e.preventDefault()
    if (adding && busy === null) add(adding)
  }

  const field = (key: 'url' | 'username' | 'password' | 'base', label: string, placeholder: string, autoFocus = false) => (
    <label className="stacked">
      <span>{label}</span>
      <input
        autoFocus={autoFocus}
        type={key === 'password' ? 'password' : 'text'}
        spellCheck={false}
        autoCapitalize="off"
        value={adding![key]}
        placeholder={placeholder}
        onChange={(e) => setAdding({ ...adding!, [key]: e.target.value })}
      />
    </label>
  )

  const form = adding && (
    <form className="address-book-form" onSubmit={submit} aria-busy={busy !== null || undefined}>
      {adding.account ? (
        <>
          <h3>{t('Contacts of {address}', { address: accounts.find((a) => a.id === adding.account)?.email ?? '' })}</h3>
          {field('url', t('Server'), 'contacts.example.com', true)}
        </>
      ) : adding.kind === 'carddav' ? (
        <>
          <h3>{t('CardDAV address book')}</h3>
          {field('username', t('Username'), 'you@icloud.com', true)}
          {field('password', t('Password'), t('An app password, where the host gives them'))}
          {field('url', t('Server'), t('Found from the username where it can be'))}
        </>
      ) : (
        <>
          <h3>{t('LDAP directory')}</h3>
          {field('url', t('Server'), 'ldaps://ldap.example.com', true)}
          {field('base', t('Search base'), t('Found on the server where it says, as dc=example,dc=com'))}
          {field('username', t('Sign in as'), t('A bind DN, or you@example.com; empty to read anonymously'))}
          {adding.username.trim() && field('password', t('Password'), '')}
        </>
      )}
      <div className="feed-actions">
        <button type="submit" className="primary" disabled={busy !== null}>
          {busy !== null ? <span className="spinner inline" /> : null} {t('Add')}
        </button>
        <button type="button" className="ghost" onClick={() => (setAdding(null), setError(null))}>
          {t('Cancel')}
        </button>
      </div>
    </form>
  )

  const status = (book: AddressBook) =>
    book.error ? (
      <span className="small feed-error">
        <CircleAlert size={12} /> {book.error}
      </span>
    ) : book.kind === 'ldap' ? (
      <span className="muted small">{book.base ? t('Searched as you type a name, under {base}', { base: book.base }) : t('Searched as you type a name')}</span>
    ) : book.count != null ? (
      <span className="muted small">
        {tn(book.count, '{n} address', '{n} addresses')}
        {book.checked && ` · ${t('read {when}', { when: shortDate(book.checked) })}`}
        {book.writable === false && ` · ${t('read only')}`}
      </span>
    ) : null

  const row = (book: AddressBook) => (
    <div key={book.id} className="feed-row" aria-busy={busy === book.id || undefined}>
      {book.kind === 'ldap' ? <Building2 size={16} className="muted" /> : <BookUser size={16} className="muted" />}
      <div className="feed-about">
        <strong>{book.name}</strong>
        <span className="muted small feed-url" title={book.url}>
          {book.url}
        </span>
        {status(book)}
      </div>
      <button className="icon" title={t('Read again')} aria-label={t('Read {name} again', { name: book.name })} disabled={busy !== null} onClick={() => run(book.id, () => api(`address-books/${book.id}/refresh`, {}))}>
        <RotateCw size={15} />
      </button>
      {confirming === book.id ? (
        <button className="ghost danger" onClick={() => (setConfirming(null), run(book.id, () => api(`address-books/${book.id}`, undefined, 'DELETE')))}>
          {t('Remove')}
        </button>
      ) : (
        <button className="icon" title={t('Remove')} aria-label={t('Remove {name}', { name: book.name })} disabled={busy !== null} onClick={() => setConfirming(book.id)}>
          <Trash2 size={15} />
        </button>
      )}
    </div>
  )

  const accountRow = (contacts: AccountContacts) => {
    const account = accounts.find((a) => a.id === contacts.account)
    if (!account) return null
    const name = account.kind === 'google' ? t('Google contacts') : t('Outlook contacts')
    return (
      <div key={account.id} className="feed-row-group">
        <div className="feed-row" aria-busy={busy === account.id || undefined}>
          <BookUser size={16} className="muted" />
          <div className="feed-about">
            <strong>{name}</strong>
            <span className="muted small feed-url">{account.email}</span>
            {contacts.error ? (
              <span className="small feed-error">
                <CircleAlert size={12} /> {contacts.error}
              </span>
            ) : !contacts.allowed ? (
              <span className="muted small">{t('The account hasn’t allowed Dispatch its contacts')}</span>
            ) : (
              contacts.count != null && (
                <span className="muted small">
                  {tn(contacts.count, '{n} address', '{n} addresses')}
                  {contacts.checked && ` · ${t('read {when}', { when: shortDate(contacts.checked) })}`}
                </span>
              )
            )}
          </div>
          {!contacts.allowed && allowing !== account.id && (
            <button className="ghost" disabled={busy !== null} onClick={() => setAllowing(account.id)}>
              {t('Allow')}
            </button>
          )}
          <button className="icon" title={t('Read again')} aria-label={t('Read {name} of {address} again', { name, address: account.email })} disabled={busy !== null} onClick={() => run(account.id, () => api(`account-contacts/${account.id}/refresh`, {}))}>
            <RotateCw size={15} />
          </button>
        </div>
        {allowing === account.id && (
          <AllowAccess account={account} permission="contacts" onAllowed={() => (setAllowing(null), run(account.id, () => api(`account-contacts/${account.id}/refresh`, {})))} />
        )}
      </div>
    )
  }

  // IMAP accounts whose contacts aren't read yet; Google's and Outlook's come with the account.
  const unread = accounts.filter((a) => a.kind === 'password' && !books?.some((b) => b.account === a.id))

  return (
    <div className="scrim" onMouseDown={onClose}>
      <div className="sheet feeds address-books" onMouseDown={(e) => e.stopPropagation()}>
        <button className="icon close" onClick={onClose} title={t('Close  Esc')}>
          <X size={16} />
        </button>
        <h2>{t('Address books')}</h2>
        <p className="muted small">
          {t(
            'Your Google and Outlook contacts come with their accounts. Contacts on a CardDAV server, as iCloud, Fastmail and Nextcloud keep them, join People, the person panel and the addresses suggested as you write as theirs do; a company’s LDAP directory is searched as you type a name.',
          )}
        </p>
        {books === null && !error && <span className="spinner" />}
        {own.map(accountRow)}
        {books?.map(row)}
        {books && !books.length && !own.length && <p className="muted small">{t('None yet.')}</p>}

        {!adding && unread.length > 0 && (
          <section className="calendar-group">
            <h3>{t('Your accounts')}</h3>
            {unread.map((account) => (
              <button key={account.id} className="ghost" disabled={busy !== null} aria-busy={busy === account.id || undefined} onClick={() => findFor(account)}>
                <BookUser size={15} /> {t('Read the contacts of {address}', { address: account.email })}
              </button>
            ))}
          </section>
        )}

        {form}
        {error && <div className="error">{error}</div>}
        {!adding && (
          <div className="feed-actions">
            <button className="ghost" onClick={() => (setError(null), setAdding(blank('carddav')))}>
              <Plus size={15} /> {t('CardDAV address book')}
            </button>
            <button className="ghost" onClick={() => (setError(null), setAdding(blank('ldap')))}>
              <Plus size={15} /> {t('LDAP directory')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
