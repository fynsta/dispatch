import { useCallback, useEffect, useRef, useState } from 'react'
import { call } from '../api'
import { idsOf } from '../mail/threads'
import { Avatar } from '../components/Avatar'
import { setLanguage, t, tn, useLanguage } from '../i18n'
import { keymapOf, keyOf, shown } from '../keys'
import { applyAppearance } from '../mail/appearance'
import type { MenuBarMail as Mail } from '../../../server/api/desktop.js'
import type { Settings } from '../../../server/api/settings.js'

/** Reload interval in milliseconds while the popover is open, to pick up mail that arrived or was read elsewhere. */
const AGAIN = 20_000
/** Delay in milliseconds before reloading after a message is marked done, so the mail copy has caught up. */
const CAUGHT_UP = 1500

/**
 * The menu bar icon's popover: the unread count and the newest unread conversations with sender, subject and
 * preview. J/K move (the keys Settings → Shortcuts gives Next and Previous), E marks done, O or ↵ opens in the window,
 * R starts a reply that ↵ sends, and Esc closes.
 */
export function MenuBar() {
  const [data, setData] = useState<{ unread: number; mail: Mail[] } | null>(null)
  const [settings, setSettings] = useState<Settings>({})
  const [failed, setFailed] = useState('')
  const [selected, setSelected] = useState(0)
  const [replying, setReplying] = useState(false)
  const [text, setText] = useState('')
  const reply = useRef<HTMLInputElement>(null)
  const page = useRef<HTMLDivElement>(null)

  const load = useCallback(() => {
    call('GET /api/menubar', {})
      .then((answer) => (setData(answer), setSelected((i) => Math.min(i, Math.max(answer.mail.length - 1, 0))), setFailed('')))
      .catch((e) => setFailed((e as Error).message))
  }, [])

  useLanguage()
  useEffect(() => {
    call('GET /api/settings').then(setSettings, () => {})
    load()
    // Reload when the popover is shown again by the icon.
    window.addEventListener('focus', load)
    const timer = setInterval(() => document.hasFocus() && load(), AGAIN)
    return () => (window.removeEventListener('focus', load), clearInterval(timer))
  }, [load])
  useEffect(() => applyAppearance(settings.appearance), [settings.appearance])
  useEffect(() => setLanguage(settings.language), [settings.language])
  useEffect(() => {
    if (replying) reply.current?.focus()
  }, [replying])
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(([entry]) => void call('POST /api/menubar/height', { height: entry.borderBoxSize[0].blockSize }).catch(() => {}))
    watch.observe(page.current!)
    return () => watch.disconnect()
  }, [])

  const mail = data?.mail ?? []
  const current = mail[selected]
  useEffect(() => document.querySelector('.menubar-row.current')?.scrollIntoView?.({ block: 'nearest' }), [selected, replying])

  async function done(m: Mail) {
    try {
      // Archives the whole conversation, not just its newest message, like Done in the main window.
      const item = { accountId: m.accountId, folder: m.folder, uid: m.uid, messageId: m.messageId }
      await call('POST /api/move', { items: [item], conversations: [{ items: [item], ids: idsOf([m]), threadId: m.threadId }], to: 'archive' })
      // Remove it from the list immediately; the reload after CAUGHT_UP brings in the next newest and the true count.
      setData((d) => d && { unread: Math.max(d.unread - 1, 0), mail: d.mail.filter((other) => other.id !== m.id) })
      setSelected((i) => Math.min(i, Math.max(mail.length - 2, 0)))
      setTimeout(load, CAUGHT_UP)
    } catch (e) {
      setFailed((e as Error).message)
    }
  }

  async function act(action: 'open' | 'reply', m: Mail, words?: string) {
    try {
      await call('POST /api/menubar', { action, mail: m, text: words })
      if (action === 'reply') (setReplying(false), setText(''), load())
    } catch (e) {
      setFailed((e as Error).message)
    }
  }

  // The main window's keys for Next, Previous, Done, Open and Reply (Settings → Shortcuts).
  const keys = keymapOf(settings.keys)
  const hint = (id: string) => shown(keys[id]?.[0] ?? '')

  useEffect(() => {
    const on = (id: string, key: string | null) => Boolean(key && keys[id]?.includes(key))
    function press(e: KeyboardEvent) {
      const key = keyOf(e)
      if (replying) {
        if (key === 'Esc') (e.preventDefault(), setReplying(false), setText(''))
        else if (key === '↵' && current && text.trim()) (e.preventDefault(), act('reply', current, text.trim()))
        return
      }
      if (key === 'Esc') return window.close()
      if (key === '↓' || on('next', key)) setSelected((i) => Math.min(i + 1, mail.length - 1))
      else if (key === '↑' || on('previous', key)) setSelected((i) => Math.max(i - 1, 0))
      else if (!current) return
      else if (on('done', key)) done(current)
      else if (key === '↵' || on('open', key)) act('open', current)
      else if (on('reply', key)) setReplying(true)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  })

  return (
    <div className="menubar" ref={page}>
      <header className="menubar-head">
        <strong>{data ? (data.unread ? tn(data.unread, '{n} unread', '{n} unread') : t('Nothing unread')) : ''}</strong>
      </header>
      {failed && <p className="menubar-note">{failed}</p>}
      <ul className="menubar-list">
        {mail.map((m, i) => (
          <li key={m.id} className={`menubar-row${i === selected ? ' current' : ''}`} onMouseMove={() => i !== selected && !replying && setSelected(i)}>
            <button className="menubar-open" onClick={() => act('open', m)}>
              <Avatar person={{ name: m.from, address: m.from.includes('@') ? m.from : undefined }} />
              <span className="menubar-text">
                <span className="menubar-from">
                  <b>{m.from}</b>
                  {m.account && <span className="menubar-account">{m.account}</span>}
                </span>
                <span className="menubar-subject">{m.subject || t('(no subject)')}</span>
                {m.preview && <span className="menubar-preview">{m.preview}</span>}
              </span>
            </button>
            {i === selected && replying && (
              <input
                ref={reply}
                className="menubar-reply"
                value={text}
                placeholder={t('Reply to {name}', { name: m.from })}
                aria-label={t('Reply')}
                onChange={(e) => setText(e.target.value)}
                onBlur={() => (setReplying(false), setText(''))}
              />
            )}
            {i === selected && !replying && (
              <span className="menubar-actions">
                <button onClick={() => done(m)}>
                  {t('Done')} <kbd>{hint('done')}</kbd>
                </button>
                <button onClick={() => setReplying(true)}>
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
