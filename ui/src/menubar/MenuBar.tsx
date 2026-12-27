import { useCallback, useEffect, useRef, useState } from 'react'
import { call, itemOf } from '../api'
import { conversationOf, subjectOf } from '../mail/threads'
import { Avatar } from '../components/Avatar'
import { TextBox } from '../components/TextBox'
import { t, tn } from '../i18n'
import { keymapOf, keyOf, shown, useWindowKeydown } from '../keys'
import { stepped } from '../listKeys'
import { useWindowLooks } from '../appearance'
import { clamp } from '../../../server/numbers.ts'
import type { MenuBarMail as Mail } from '../../../server/api/desktop.ts'
import { DEFAULT_SHOWN_SETTINGS } from '../../../server/api/settings.ts'
import { SECOND_MS } from '../../../server/text/dates.ts'

const AGAIN = 20 * SECOND_MS
const CAUGHT_UP = 1500

export function MenuBar() {
  const [data, setData] = useState<{ unread: number; mail: Mail[] } | null>(null)
  const [settings, setSettings] = useState(DEFAULT_SHOWN_SETTINGS)
  const [failed, setFailed] = useState('')
  const [selected, setSelected] = useState(0)
  const [prompt, setPrompt] = useState<'reply' | 'folder' | null>(null)
  const [text, setText] = useState('')
  const reply = useRef<HTMLInputElement>(null)
  const page = useRef<HTMLDivElement>(null)

  const load = useCallback(() => {
    call('GET /api/settings').then(setSettings, () => {})
    call('GET /api/menubar', {})
      .then((answer) => (setData(answer), setSelected((i) => clamp(i, 0, Math.max(answer.mail.length - 1, 0))), setFailed('')))
      .catch((e) => setFailed((e as Error).message))
  }, [])

  useEffect(() => {
    load()
    window.addEventListener('focus', load)
    const timer = setInterval(() => document.hasFocus() && load(), AGAIN)
    return () => (window.removeEventListener('focus', load), clearInterval(timer))
  }, [load])
  useWindowLooks(settings)
  useEffect(() => {
    if (prompt === 'reply') reply.current?.focus()
  }, [prompt])
  const loaded = Boolean(data || failed)
  useEffect(() => {
    if (!loaded || typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(([entry]) => void call('POST /api/menubar/height', { height: entry.borderBoxSize[0].blockSize }).catch(() => {}))
    watch.observe(page.current!)
    return () => watch.disconnect()
  }, [loaded])

  const mail = data?.mail ?? []
  const current = mail[selected]
  useEffect(() => void document.querySelector('.menubar-row.current')?.scrollIntoView?.({ block: 'nearest' }), [selected, prompt])

  const endPrompt = () => (setPrompt(null), setText(''))
  const attempt = (work: () => Promise<void>) => void work().catch((e: Error) => setFailed(e.message))

  async function moveToDone(m: Mail) {
    await call('POST /api/move', { items: [itemOf(m)], conversations: [conversationOf([m])], to: 'archive' })
    setData((d) => d && { unread: Math.max(d.unread - 1, 0), mail: d.mail.filter((other) => other.id !== m.id) })
    setSelected((i) => clamp(i, 0, Math.max(mail.length - 2, 0)))
    setTimeout(load, CAUGHT_UP)
  }

  const done = (m: Mail) => (m.hasDoneFolder ? attempt(() => moveToDone(m)) : setPrompt('folder'))

  const makeFolder = (m: Mail) =>
    attempt(async () => {
      endPrompt()
      await call('POST /api/folders/done', { accountId: m.accountId })
      setData((d) => d && { ...d, mail: d.mail.map((other) => (other.accountId === m.accountId ? { ...other, hasDoneFolder: true } : other)) })
      await moveToDone(m)
    })

  const act = (action: 'open' | 'reply', m: Mail, words?: string) =>
    attempt(async () => {
      await call('POST /api/menubar', { action, mail: m, text: words })
      if (action === 'reply') (endPrompt(), load())
    })

  const keys = keymapOf(settings.keys)
  const hint = (id: string) => shown(keys[id]?.[0] ?? '')

  const on = (id: string, key: string | null) => Boolean(key && keys[id]?.includes(key))
  useWindowKeydown((e) => {
    const key = keyOf(e)
    if (prompt) {
      if (key === 'Esc') endPrompt()
      else if (key !== '↵' || !current || e.target instanceof HTMLButtonElement) return
      else if (prompt === 'folder') makeFolder(current)
      else if (text.trim()) act('reply', current, text.trim())
      else return
      return e.preventDefault()
    }
    if (key === 'Esc') return window.close()
    if (key === '↓' || on('next', key)) setSelected((i) => stepped(i, 1, mail.length))
    else if (key === '↑' || on('previous', key)) setSelected((i) => stepped(i, -1, mail.length))
    else if (!current) return
    else if (on('done', key)) done(current)
    else if (key === '↵' || on('open', key)) act('open', current)
    else if (on('reply', key)) setPrompt('reply')
    else return
    e.preventDefault()
  })

  return (
    <div className="menubar" ref={page}>
      <header className="menubar-head">
        <strong>{data ? (data.unread ? tn(data.unread, '{n} unread', '{n} unread') : t('Nothing unread')) : ''}</strong>
      </header>
      {failed && <p className="menubar-note">{failed}</p>}
      <ul className="menubar-list">
        {mail.map((m, i) => (
          <li key={m.id} className={`menubar-row${i === selected ? ' current' : ''}`} onMouseMove={() => i !== selected && !prompt && setSelected(i)}>
            <button className="menubar-open" onClick={() => act('open', m)}>
              <Avatar person={{ name: m.from, address: m.from.includes('@') ? m.from : undefined }} />
              <span className="menubar-text">
                <span className="menubar-from">
                  <b>{m.from}</b>
                  {m.account && <span className="menubar-account">{m.account}</span>}
                </span>
                <span className="menubar-subject">{subjectOf(m.subject)}</span>
                {m.preview && <span className="menubar-preview">{m.preview}</span>}
              </span>
            </button>
            {i === selected && prompt === 'reply' && (
              <TextBox
                ref={reply}
                className="menubar-reply"
                value={text}
                placeholder={t('Reply to {name}', { name: m.from })}
                aria-label={t('Reply')}
                onChange={(e) => setText(e.target.value)}
                onBlur={endPrompt}
              />
            )}
            {i === selected && prompt === 'folder' && (
              <div className="menubar-question" role="alertdialog" aria-label={t('Make a Done folder?')}>
                <b>{t('Make a Done folder?')}</b>
                <span>{t('It’s called “Archive” in other mail apps.')}</span>
                <span className="menubar-actions">
                  <button onClick={() => makeFolder(m)}>
                    {t('Make folder')} <kbd>↵</kbd>
                  </button>
                  <button onClick={endPrompt}>
                    {t('Cancel')} <kbd>Esc</kbd>
                  </button>
                </span>
              </div>
            )}
            {i === selected && !prompt && (
              <span className="menubar-actions">
                <button onClick={() => done(m)}>
                  {t('Done')} <kbd>{hint('done')}</kbd>
                </button>
                <button onClick={() => setPrompt('reply')}>
                  {t('Reply')} <kbd>{hint('reply')}</kbd>
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>
      {data && !mail.length && <p className="menubar-empty">{t('You are all caught up.')}</p>}
    </div>
  )
}
