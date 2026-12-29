import { EventEmitter } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import addressparser from 'nodemailer/lib/addressparser'

const hosts = new Map()

export const IMAP_FOLDERS = [
  { path: 'INBOX', specialUse: '\\Inbox' },
  { path: 'Sent', specialUse: '\\Sent' },
  { path: 'Drafts', specialUse: '\\Drafts' },
  { path: 'Archive', specialUse: '\\Archive' },
  { path: 'Junk', specialUse: '\\Junk' },
  { path: 'Trash', specialUse: '\\Trash' },
]

export const GMAIL_FOLDERS = [
  { path: 'INBOX', specialUse: '\\Inbox' },
  { path: '[Gmail]', flags: ['\\Noselect'] },
  { path: '[Gmail]/All Mail', specialUse: '\\All' },
  { path: '[Gmail]/Drafts', specialUse: '\\Drafts' },
  { path: '[Gmail]/Sent Mail', specialUse: '\\Sent' },
  { path: '[Gmail]/Spam', specialUse: '\\Junk' },
  { path: '[Gmail]/Starred', specialUse: '\\Flagged' },
  { path: '[Gmail]/Trash', specialUse: '\\Trash' },
]

let made = 0

export function dateHeader(date: Date, zone?: string) {
  const pad = (n: number) => String(n).padStart(2, '0')
  const minutes = zone ? (zone[0] === '-' ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(3))) : -date.getTimezoneOffset()
  const there = new Date(+date + minutes * 60_000).toUTCString().replace(' GMT', '')
  return `${there} ${minutes < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(minutes) / 60))}${pad(Math.abs(minutes) % 60)}`
}

export function rawMessage({
  from = 'Anna Schmidt <anna@example.com>',
  to = 'Me <me@example.com>',
  cc,
  subject = 'Hello',
  messageId = `<m${++made}@example.com>`,
  inReplyTo,
  references,
  date = new Date('2026-10-01T10:00:00Z'),
  contentType = 'text/plain; charset=utf-8',
  encoding,
  headers = [],
  body = 'Hi there.',
} = {}) {
  return [
    `From: ${from}`,
    `To: ${to}`,
    cc && `Cc: ${cc}`,
    `Subject: ${subject}`,
    `Date: ${typeof date === 'string' ? date : date.toUTCString()}`,
    messageId && `Message-ID: ${messageId}`,
    inReplyTo && `In-Reply-To: ${inReplyTo}`,
    references && `References: ${references}`,
    'MIME-Version: 1.0',
    contentType && `Content-Type: ${contentType}`,
    encoding && `Content-Transfer-Encoding: ${encoding}`,
    ...headers,
    '',
    body,
  ]
    .filter((line) => typeof line === 'string')
    .join('\r\n')
}

function fieldsOf(source) {
  const text = source.toString()
  const end = text.search(/\r?\n\r?\n/)
  const fields = []
  for (const line of (end < 0 ? text : text.slice(0, end)).split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && fields.length) fields.at(-1).lines.push(line)
    else fields.push({ name: line.slice(0, line.indexOf(':')).trim().toLowerCase(), lines: [line] })
  }
  return fields
}

const valueOf = (fields, name) =>
  fields
    .find((f) => f.name === name)
    ?.lines.join(' ')
    .replace(/^[^:]*:\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()

function envelopeOf(source) {
  const fields = fieldsOf(source)
  const people = (name) => addressparser(valueOf(fields, name) ?? '', { flatten: true }).map(({ name, address }) => ({ name, address }))
  const date = valueOf(fields, 'date')
  return {
    date: date ? new Date(date) : undefined,
    subject: valueOf(fields, 'subject'),
    from: people('from'),
    to: people('to'),
    cc: people('cc'),
    replyTo: valueOf(fields, 'reply-to') ? people('reply-to') : people('from'),
    messageId: valueOf(fields, 'message-id')?.match(/<[^>]+>/)?.[0],
    inReplyTo: valueOf(fields, 'in-reply-to'),
  }
}

function bodyOf(source) {
  const at = source.indexOf('\r\n\r\n')
  return at < 0 ? Buffer.alloc(0) : source.subarray(at + 4)
}

export class FakeHost {
  constructor(name = 'imap.example.com', { folders = IMAP_FOLDERS, uidplus = true, move = true, headersEnd = '\r\n\r\n', greeting = 'Dovecot ready.', user = null } = {}) {
    this.name = name
    this.greeting = greeting
    this.uidplus = uidplus
    this.move = move
    this.headersEnd = headersEnd
    this.mailboxes = new Map()
    this.clients = new Set()
    this.connections = []
    this.calls = []
    this.refuseDelete = null
    this.refuseMove = false
    this.refuseAppend = false
    this.refuseExpunge = false
    this.failConnect = 0
    this.failOpen = 0
    this.flagRows = false
    // Gmail refuses logins past the connections an account may have.
    this.refuseLogin = null
    this.down = false
    this.gmail = folders.some((f) => f.specialUse === '\\All')
    this.emailIds = 0
    // Gmail tells a session of new mail only at a NOOP, and ignores a UID the session hasn't been told of in an action.
    this.lateExists = 0
    // Gmail takes a while to index a stored message: a header search misses it, a search by X-GM-MSGID finds it.
    this.slowIndex = false
    this.delays = { searches: 0, moves: 0 }
    this.checkLogin = null
    this.rights = null
    this.namespaces = undefined
    for (const folder of folders) this.addFolder(folder)
    hosts.set(user ? `${name} ${user}` : name, this)
  }

  async slow(kind) {
    if (this.delays[kind]) await delay(this.delays[kind])
  }

  addFolder({ path, specialUse, flags = [] }) {
    this.mailboxes.set(path, { path, name: path.split('/').at(-1), specialUse, flags, messages: [], nextUid: 1, uidValidity: 1n })
  }

  box(path) {
    const box = this.mailboxes.get(path)
    if (!box) throw new Error(`Mailbox doesn't exist: ${path}`)
    return box
  }

  add(path, fields = {}) {
    const box = this.box(path)
    const prevCount = box.messages.length
    const added = [fields].flat().map((f) => this.store(box, f))
    this.announce(box, prevCount)
    return Array.isArray(fields) ? added : added[0]
  }

  store(box, { source, flags = [], labels = [], threadId = null, internalDate, unreadable = null, structure = null, ...fields }) {
    const raw = Buffer.from(source ?? rawMessage(fields))
    const envelope = envelopeOf(raw)
    const message = { uid: box.nextUid++, flags: new Set(flags), labels: new Set(labels), threadId, internalDate: internalDate ?? envelope.date, source: raw, envelope, unreadable, structure }
    if (this.gmail) message.emailId = String(++this.emailIds)
    if (this.slowIndex) message.unindexed = true
    box.messages.push(message)
    return message
  }

  put(path, message) {
    const box = this.box(path)
    const prevCount = box.messages.length
    const copy = { ...message, uid: box.nextUid++, flags: new Set(message.flags), labels: this.gmail ? message.labels : new Set(message.labels) }
    box.messages.push(copy)
    this.announce(box, prevCount)
    return copy
  }

  index() {
    for (const box of this.mailboxes.values()) for (const m of box.messages) delete m.unindexed
  }

  announce(box, prevCount) {
    for (const client of this.clients) {
      if (client.watching !== box.path || !client.usable) continue
      client.mailbox.exists = box.messages.length
      client.emit('exists', { path: box.path, count: box.messages.length, prevCount })
    }
  }

  messages(path) {
    return this.box(path).messages
  }

  called(name) {
    return this.calls.filter((c) => c.name === name)
  }
}

export class FakeImapFlow extends EventEmitter {
  constructor(options) {
    super()
    this.options = options
    this.host = hosts.get(`${options.host} ${options.auth?.user}`) ?? hosts.get(options.host)
    this.usable = false
    this.closed = false
    this.loggedOut = false
    this.mailbox = false
    // Neither CONDSTORE nor QRESYNC, as on Outlook.
    this.enabled = new Set()
    this.watching = null
    this.lock = Promise.resolve()
    this.host?.connections.push(this)
  }

  record(name, ...args) {
    this.host.calls.push({ client: this, name, path: this.mailbox?.path, args })
  }

  async connect() {
    if (!this.host) throw new Error(`getaddrinfo ENOTFOUND ${this.options.host}`)
    if (this.host.failConnect > 0 || this.host.down) {
      this.host.failConnect -= 1
      throw new Error('connect ECONNREFUSED')
    }
    if (this.host.refuseLogin) throw Object.assign(new Error('Command failed'), { responseText: this.host.refuseLogin })
    const refused = this.host.checkLogin?.(this.options.auth)
    if (refused) throw Object.assign(new Error('Command failed'), { responseText: refused, authenticationFailed: true })
    this.usable = true
    this.greeting = this.host.greeting
    this.capabilities = new Map([['IMAP4rev1', true], ...(this.host.uidplus ? [['UIDPLUS', true]] : []), ...(this.host.move ? [['MOVE', true]] : []), ...(this.host.rights ? [['ACL', true]] : []), ...(this.host.listStatus ? [['LIST-STATUS', true]] : []), ...(this.host.marksFolders ? [['CREATE-SPECIAL-USE', true]] : [])])
    this.namespaces = this.host.namespaces
    this.host.clients.add(this)
  }

  async exec(command, attributes, options = {}) {
    this.record('exec', command, attributes)
    const name = attributes?.[0]?.value
    if (command === 'CREATE' && this.host.marksFolders) {
      this.host.addFolder({ path: name, specialUse: attributes[1][1][0].value })
      return { next() {} }
    }
    if (command !== 'MYRIGHTS' || !this.host.rights) throw Object.assign(new Error('Command failed'), { responseText: 'Unknown command' })
    if (!(name in this.host.rights)) throw Object.assign(new Error('Command failed'), { responseText: 'Mailbox doesn’t exist' })
    await options.untagged?.MYRIGHTS?.({ attributes: [{ value: name }, { value: this.host.rights[name] }] })
    return { next() {} }
  }

  async logout() {
    this.loggedOut = true
    this.drop()
  }

  drop() {
    if (this.closed) return
    this.closed = true
    this.usable = false
    this.host.clients.delete(this)
    this.emit('close')
  }

  select(path) {
    const box = this.host.box(path)
    if (this.mailbox?.path !== path) this.mailbox = { path, exists: box.messages.length, uidValidity: box.uidValidity, uidNext: box.nextUid, told: box.nextUid }
    return this.mailbox
  }

  async getMailboxLock(path) {
    const before = this.lock
    let release
    this.lock = new Promise((resolve) => (release = resolve))
    await before
    try {
      this.select(path)
    } catch (e) {
      release()
      throw e
    }
    return { path, release }
  }

  async mailboxOpen(path) {
    this.record('mailboxOpen', path)
    if (this.host.failOpen > 0) {
      this.host.failOpen -= 1
      throw new Error('Command failed')
    }
    this.watching = path
    const box = this.host.box(path)
    this.mailbox = { path, exists: box.messages.length, uidValidity: box.uidValidity, uidNext: box.nextUid, told: box.nextUid }
    return this.mailbox
  }

  async mailboxClose() {
    this.record('mailboxClose')
    this.mailbox = false
    this.watching = null
    return true
  }

  async noop() {
    this.record('noop')
    if (!this.mailbox) return
    if (this.host.gmail && this.host.lateExists > 0) {
      this.host.lateExists -= 1
      return
    }
    this.mailbox.exists = this.host.messages(this.mailbox.path).length
    this.mailbox.told = this.host.box(this.mailbox.path).nextUid
  }

  told(m) {
    return !this.host.gmail || m.uid < (this.mailbox.told ?? Infinity)
  }

  async list(options = {}) {
    this.record('list', options)
    return [...this.host.mailboxes.values()].map((b) => ({
      path: b.path,
      name: b.name,
      delimiter: '/',
      flags: new Set(b.flags),
      specialUse: b.specialUse,
      ...(options.statusQuery && { status: this.statusOf(b.path) }),
    }))
  }

  async getQuota() {
    return false
  }

  async status(path, query) {
    this.record('status', path, query)
    return this.statusOf(path)
  }

  statusOf(path) {
    const messages = this.host.messages(path)
    const box = this.host.box(path)
    return { path, messages: messages.length, unseen: messages.filter((m) => !m.flags.has('\\Seen')).length, uidNext: box.nextUid, uidValidity: box.uidValidity }
  }

  resolve(range, byUid) {
    const messages = this.host.messages(this.mailbox.path)
    const max = byUid ? Math.max(0, ...messages.map((m) => m.uid)) : messages.length
    const wanted = new Set()
    for (const part of String(range).split(',')) {
      const [a, b = a] = part.split(':').map((n) => (n === '*' ? max : Number(n)))
      for (let n = Math.min(a, b); n <= Math.max(a, b); n++) wanted.add(n)
    }
    return messages.map((m, i) => ({ m, seq: i + 1 })).filter(({ m, seq }) => this.told(m) && wanted.has(byUid ? m.uid : seq))
  }

  fetched({ m, seq }, query) {
    const result = { seq, uid: m.uid }
    if (query.flags) result.flags = new Set(m.flags)
    if (query.envelope) result.envelope = m.envelope
    if (query.internalDate) result.internalDate = m.internalDate
    if (query.threadId && m.threadId) result.threadId = m.threadId
    if (query.emailId && m.emailId) result.emailId = m.emailId
    // Gmail leaves out the label of the folder open, as \Draft in Drafts.
    if (query.labels && this.host.gmail) result.labels = new Set([...m.labels].filter((l) => !(l === '\\Draft' && this.host.box(this.mailbox.path).specialUse === '\\Drafts')))
    if (query.source) result.source = m.source
    if (query.size) result.size = m.source.length
    if (query.bodyStructure) result.bodyStructure = m.structure ?? { type: valueOf(fieldsOf(m.source), 'content-type')?.split(';')[0].toLowerCase(), parameters: {}, size: bodyOf(m.source).length }
    if (query.headers) {
      const lines = fieldsOf(m.source).filter((f) => query.headers === true || query.headers.includes(f.name)).flatMap((f) => f.lines)
      result.headers = Buffer.from(lines.join('\r\n') + this.host.headersEnd)
    }
    if (query.bodyParts) result.bodyParts = new Map(query.bodyParts.map((p) => [p.key.toLowerCase(), bodyOf(m.source).subarray(0, p.maxLength)]))
    return result
  }

  async fetchAll(range, query, options = {}) {
    this.record('fetchAll', range, query, options)
    const found = this.resolve(range, options.uid)
    this.hangUpOn(found, query)
    const rows = found.map((one) => this.fetched(one, query))
    if (this.host.flagRows) rows.push(...found.map(({ m, seq }) => ({ seq, uid: m.uid, flags: new Set(m.flags) })))
    return rows
  }

  hangUpOn(found, query) {
    const fails = ({ m }) =>
      m.unreadable === 'all' ? Boolean(query.envelope || query.headers || query.bodyParts || query.bodyStructure || query.source) : m.unreadable === 'text' && Boolean(query.bodyParts || query.source)
    if (!found.some(fails)) return
    this.drop()
    throw Object.assign(new Error('Connection not available'), { code: 'NoConnection' })
  }

  async fetchOne(range, query, options = {}) {
    this.record('fetchOne', range, query, options)
    this.hangUpOn(this.resolve(range, options.uid), query)
    const [found] = this.resolve(range, options.uid)
    return found ? this.fetched(found, query) : false
  }

  matches(m, query) {
    if (query.all) return true
    if (query.uid) return String(query.uid).split(',').some((part) => { const [a, b = a] = part.split(':').map((n) => (n === '*' ? Infinity : Number(n))); return m.uid >= a && m.uid <= b })
    if (query.deleted) return m.flags.has('\\Deleted')
    if (query.or) return query.or.some((q) => this.matches(m, q))
    const [, rest, without] = query.gmraw?.match(/^(.*?) ?-in:(inbox|sent|drafts)$/) ?? []
    if (without) {
      const box = [...this.host.mailboxes.values()].find((b) => b.specialUse?.toLowerCase() === `\\${without}`)
      return !box?.messages.some((other) => other.envelope.messageId === m.envelope.messageId) && this.matches(m, rest ? { gmraw: rest } : { all: true })
    }
    const text = query.text ?? query.gmraw
    const id = query.gmraw?.match(/^rfc822msgid:<?([^>\s]+)>?$/i)?.[1]
    if (id) return (valueOf(fieldsOf(m.source), 'message-id') ?? '').replace(/^<|>$/g, '') === id
    if (query.gmraw && / OR |\b(?:after|before):/.test(query.gmraw)) {
      const either = query.gmraw.replace(/\b(?:after|before):\S+/g, '').split(/\s+OR\s+/).map((w) => w.trim().replace(/^"|"$/g, '')).filter(Boolean)
      return either.some((w) => m.source.toString().toLowerCase().includes(w.toLowerCase()))
    }
    if (text) return m.source.toString().toLowerCase().includes(text.toLowerCase())
    if (query.threadId) return m.threadId === query.threadId
    if (query.emailId) return m.emailId === query.emailId
    if ('flagged' in query) return m.flags.has('\\Flagged') === query.flagged
    if ('seen' in query) return m.flags.has('\\Seen') === query.seen
    if (query.larger) return m.source.length > query.larger
    if (query.smaller) return m.source.length < query.smaller
    if (query.header) {
      if (m.unindexed) return false
      const fields = fieldsOf(m.source)
      return Object.entries(query.header).every(([name, value]) => (valueOf(fields, name) ?? '').toLowerCase().includes(value.toLowerCase()))
    }
    return false
  }

  async search(query, options = {}) {
    this.record('search', query, options)
    await this.host.slow('searches')
    return this.host
      .messages(this.mailbox.path)
      .map((m, i) => ({ m, seq: i + 1 }))
      .filter(({ m }) => this.matches(m, query))
      .map(({ m, seq }) => (options.uid ? m.uid : seq))
  }

  async messageFlagsAdd(range, flags, options = {}) {
    this.record('messageFlagsAdd', range, flags, options)
    for (const { m } of this.resolve(range, options.uid)) {
      if (!options.useLabels) {
        flags.forEach((f) => m.flags.add(f))
        continue
      }
      for (const label of flags) {
        m.labels.add(label)
        const path = label === '\\Inbox' ? 'INBOX' : label
        if (this.host.mailboxes.has(path) && path !== this.mailbox.path) this.host.put(path, m)
      }
    }
    return true
  }

  async messageFlagsRemove(range, flags, options = {}) {
    this.record('messageFlagsRemove', range, flags, options)
    for (const { m } of this.resolve(range, options.uid)) {
      if (!options.useLabels) {
        flags.forEach((f) => m.flags.delete(f))
        continue
      }
      for (const label of flags) {
        m.labels.delete(label)
        const path = label === '\\Inbox' ? 'INBOX' : label
        if (!this.host.mailboxes.has(path)) continue
        const there = this.host.messages(path)
        for (const copy of there.filter((c) => c.labels === m.labels)) there.splice(there.indexOf(copy), 1)
      }
    }
    return true
  }

  async messageMove(range, destination, options = {}) {
    this.record('messageMove', range, destination, options)
    await this.host.slow('moves')
    if (this.host.refuseMove) return false
    this.host.box(destination)
    const messages = this.host.messages(this.mailbox.path)
    const uidMap = new Map()
    for (const { m } of this.resolve(range, options.uid)) {
      messages.splice(messages.indexOf(m), 1)
      if (this.host.gmail) {
        // On Gmail a folder is a label: moving out of one takes that label off and the message stays elsewhere.
        const from = this.host.box(this.mailbox.path)
        const label = from.path === 'INBOX' ? '\\Inbox' : from.specialUse ? null : from.path
        if (label) m.labels.delete(label)
        if (from.specialUse === '\\Flagged') for (const box of this.host.mailboxes.values()) for (const c of box.messages) if (c.labels === m.labels) c.flags.delete('\\Flagged')
        const there = this.host.messages(destination).find((c) => c.labels === m.labels)
        if (there && this.host.box(destination).specialUse === '\\All') {
          uidMap.set(m.uid, there.uid)
          continue
        }
      }
      uidMap.set(m.uid, this.host.put(destination, m).uid)
    }
    return this.host.uidplus ? { path: this.mailbox.path, destination, uidMap } : { path: this.mailbox.path, destination }
  }

  async messageCopy(range, destination, options = {}) {
    this.record('messageCopy', range, destination, options)
    if (this.host.refuseMove) return false
    this.host.box(destination)
    const uidMap = new Map()
    for (const { m } of this.resolve(range, options.uid)) uidMap.set(m.uid, this.host.put(destination, m).uid)
    return this.host.uidplus ? { path: this.mailbox.path, destination, uidMap } : { path: this.mailbox.path, destination }
  }

  async messageDelete(range, options = {}) {
    this.record('messageDelete', range, options)
    const messages = this.host.messages(this.mailbox.path)
    const doomed = this.resolve(range, options.uid).map(({ m }) => m)
    doomed.forEach((m) => m.flags.add('\\Deleted'))
    if (this.host.refuseExpunge) return false
    const gone = this.host.uidplus && options.uid ? doomed : messages.filter((m) => m.flags.has('\\Deleted'))
    for (const m of gone) messages.splice(messages.indexOf(m), 1)
    return true
  }

  async mailboxCreate(path) {
    this.record('mailboxCreate', path)
    if (this.host.mailboxes.has(path)) throw new Error(`Mailbox can't be created: ${path}`)
    this.host.addFolder({ path })
    return { path, created: true }
  }

  async mailboxSubscribe(path) {
    this.record('mailboxSubscribe', path)
    return true
  }

  async mailboxRename(path, newPath) {
    this.record('mailboxRename', path, newPath)
    this.host.box(path)
    if (this.host.mailboxes.has(newPath)) throw new Error(`Mailbox already exists: ${newPath}`)
    for (const [p, box] of [...this.host.mailboxes]) {
      if (p !== path && !p.startsWith(`${path}/`)) continue
      this.host.mailboxes.delete(p)
      const to = newPath + p.slice(path.length)
      this.host.mailboxes.set(to, { ...box, path: to, name: to.split('/').at(-1) })
    }
    return { path, newPath }
  }

  // Like Dovecot, a folder with others in it isn't deleted.
  async mailboxDelete(path) {
    this.record('mailboxDelete', path)
    this.host.box(path)
    if (this.host.refuseDelete) throw Object.assign(new Error('Command failed'), { responseText: this.host.refuseDelete })
    if ([...this.host.mailboxes.keys()].some((p) => p.startsWith(`${path}/`))) throw new Error(`Mailbox has children, delete them first: ${path}`)
    this.host.mailboxes.delete(path)
    return { path }
  }

  async append(path, content, flags = [], idate) {
    this.record('append', path, content, flags)
    if (this.host.refuseAppend) return false
    const message = this.host.add(path, { source: content, flags, internalDate: idate })
    return this.host.uidplus ? { destination: path, uid: message.uid, uidValidity: this.host.box(path).uidValidity } : { destination: path }
  }
}
