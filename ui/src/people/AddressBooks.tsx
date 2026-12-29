import { BookUser, Building2, Plus } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { AllowAccess } from '../settings/Access'
import { call } from '../api'
import { CardEmpty, Group } from '../components/Controls'
import { AccountTitle, SourceRow } from '../settings/Connections'
import { Offer } from '../components/Offer'
import { TextBox } from '../components/TextBox'
import { SetAside } from '../settings/SetAside'
import { t, tn } from '../i18n'
import { shortDate } from '../times'
import { refuseUndo } from '../undoing'
import { useWork } from '../useWork'
import { useSettingsUndo } from '../settings/undoing'
import type { SectionEntry } from '../settings/sections'
import type { Account } from '../../../server/api/accounts.ts'
import type { AccountContacts, AddressBook, NewAddressBook } from '../../../server/api/people.ts'
import type { Settings } from '../../../server/api/settings.ts'
import { phrase } from '../../../server/text/i18n.ts'
import { accountName } from '../../../server/accounts/names.ts'
import { providerOf } from '../../../server/mail/providers.ts'

const blockedOf = (settings: Settings) => Object.keys(settings.blocked)

export const addressBooksSection: SectionEntry = {
  id: 'address-books',
  label: phrase('People'),
  icon: BookUser,
  find: [
    { label: phrase('People'), also: 'contacts turn off' },
    { label: phrase('Blocked'), also: 'unblock', when: (s) => blockedOf(s).length > 0 },
    { label: phrase('Other address books'), also: 'address books carddav ldap contacts google outlook icloud' },
  ],
}

export function Blocked({ settings, onUnblock }: { settings: Settings; onUnblock: (address: string) => void }) {
  const blocked = blockedOf(settings)
  if (!blocked.length) return null
  return (
    <Group>
      <SetAside label={t('Blocked')} items={blocked.map((address) => [address, address])} undo={t('Unblock')} onUndo={onUnblock} />
    </Group>
  )
}

type Adding = Required<Omit<NewAddressBook, 'account'>> & { account?: string }

const blank = (kind: Adding['kind'], account?: string): Adding => ({ kind, url: '', username: '', password: '', base: '', account })

export function AddressBookSettings({ accounts, onChanged }: { accounts: Account[]; onChanged: () => void }) {
  const [books, setBooks] = useState<AddressBook[] | null>(null)
  const [own, setOwn] = useState<AccountContacts[]>([])
  const [allowing, setAllowing] = useState<string | null>(null)
  const [adding, setAdding] = useState<Adding | null>(null)

  const { undoable, cannotUndo, undosDone } = useSettingsUndo()
  const { busy, working, error, setError, run } = useWork(() => reload().then(onChanged))
  const reload = (): Promise<unknown> =>
    Promise.all([call('GET /api/address-books'), call('GET /api/account-contacts').catch(() => [])])
      .then(([books, own]) => (setBooks(books), setOwn(own)))
      .catch((e) => setError(e.message))
  useEffect(() => {
    reload()
  }, [undosDone])

  const remove = ({ id }: AddressBook) => call('DELETE /api/address-books/:id', { id })
  const save = (book: NewAddressBook & { account?: string }) =>
    run(
      () =>
        undoable(call('POST /api/address-books', book), (added) => {
          const signedInAgain = books?.some(({ id }) => id === added.id)
          return signedInAgain ? refuseUndo() : remove(added).then(onChanged)
        }),
      book.account,
    )
  const add = (form: Adding) => save(form).then((done) => done && setAdding(null))
  const findFor = (account: Account) => save({ kind: 'carddav', account: account.id }).then((done) => !done && setAdding(blank('carddav', account.id)))
  const refreshAccount = (account: Account) => run(() => call('POST /api/account-contacts/:id/refresh', { id: account.id }), account.id)

  function submit(e: FormEvent) {
    e.preventDefault()
    if (adding && !busy) add(adding)
  }

  const field = (key: 'url' | 'username' | 'password' | 'base', label: string, placeholder: string, autoFocus = false) => (
    <label className="stacked">
      <span>{label}</span>
      <TextBox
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
    <form className="address-book-form" onSubmit={submit} aria-busy={busy || undefined}>
      {adding.account ? (
        <>
          <h3>{t('Contacts of {address}', { address: accountName(accounts.find((a) => a.id === adding.account) ?? { email: '' }) })}</h3>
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
        <button type="submit" className="primary" disabled={busy}>
          {busy && <span className="spinner inline" />} {t('Add')}
        </button>
        <button type="button" className="ghost" onClick={() => (setAdding(null), setError(null))}>
          {t('Cancel')}
        </button>
      </div>
    </form>
  )

  const counted = (count: number, checked?: string | null) => tn(count, '{n} address', '{n} addresses') + (checked ? ` · ${t('read {when}', { when: shortDate(checked, { inSentence: true }) })}` : '')
  const status = (book: AddressBook) =>
    book.kind === 'ldap'
      ? book.base
        ? t('Searched as you type a name, under {base}', { base: book.base })
        : t('Searched as you type a name')
      : book.count != null && counted(book.count, book.checked) + (book.writable === false ? ` · ${t('read only')}` : '')

  const row = (book: AddressBook) => (
    <SourceRow
      key={book.id}
      busy={working === book.id}
      disabled={busy}
      mark={book.kind === 'ldap' ? <Building2 size={16} className="muted" /> : <BookUser size={16} className="muted" />}
      name={<strong>{book.name}</strong>}
      url={book.url}
      error={book.error}
      status={status(book)}
      refresh={{ title: t('Read again'), label: t('Read {name} again', { name: book.name }), run: () => run(() => call('POST /api/address-books/:id/refresh', { id: book.id }), book.id) }}
      remove={{ title: t('Remove'), label: t('Remove {name}', { name: book.name }), ask: t('Remove {name}?', { name: book.name }), run: () => run(() => cannotUndo(remove(book)), book.id) }}
    />
  )

  const accountLines = (account: Account, contacts: AccountContacts) => {
    const name = t(providerOf(account).contacts!)
    return (
      <>
        <SourceRow
          busy={working === account.id}
          disabled={busy}
          mark={<BookUser size={16} className="muted" />}
          name={<strong>{name}</strong>}
          error={contacts.error}
          status={!contacts.allowed ? t('The account hasn’t allowed Dispatch its contacts') : contacts.count != null && counted(contacts.count, contacts.checked)}
          refresh={{ title: t('Read again'), label: t('Read {name} of {address} again', { name, address: accountName(account) }), run: () => refreshAccount(account) }}
        >
          {!contacts.allowed && allowing !== account.id && (
            <button className="ghost" disabled={busy} onClick={() => setAllowing(account.id)}>
              {t('Allow')}
            </button>
          )}
        </SourceRow>
        {allowing === account.id && <AllowAccess account={account} permission="contacts" onAllowed={() => (setAllowing(null), refreshAccount(account))} />}
      </>
    )
  }

  const others = books?.filter((b) => !b.account) ?? []
  return (
    <div className="address-books connections">
      {books === null && !error && <span className="spinner" />}

      {books &&
        accounts.map((account) => {
          const contacts = own.find((c) => c.account === account.id)
          const its = books.filter((b) => b.account === account.id)
          return (
            <Group
              key={account.id}
              busy={working === account.id}
              title={<AccountTitle account={account} />}
            >
              {contacts && accountLines(account, contacts)}
              {its.map(row)}
              {account.kind === 'password' &&
                !its.length &&
                (adding?.account === account.id ? (
                  form
                ) : (
                  <Offer text={t('Not read yet')}>
                    <button className="ghost" disabled={busy} onClick={() => findFor(account)}>
                      <BookUser size={15} /> {t('Access its contacts')}
                    </button>
                  </Offer>
                ))}
              {account.kind !== 'password' && !contacts && <CardEmpty>{t('Its contacts couldn’t be read.')}</CardEmpty>}
            </Group>
          )
        })}

      {books && (
        <Group title={t('Other address books')}>
          {others.map(row)}
          {!others.length && !(adding && !adding.account) && <CardEmpty>{t('None yet.')}</CardEmpty>}
          {adding && !adding.account ? (
            form
          ) : (
            <>
              <button className="settings-card-add" onClick={() => (setError(null), setAdding(blank('carddav')))}>
                <Plus size={15} /> {t('CardDAV address book…')}
              </button>
              <button className="settings-card-add" onClick={() => (setError(null), setAdding(blank('ldap')))}>
                <Plus size={15} /> {t('LDAP directory…')}
              </button>
            </>
          )}
        </Group>
      )}

      {error && <div className="error">{error}</div>}
    </div>
  )
}
