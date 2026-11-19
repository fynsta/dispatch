// @ts-check
// Clean up mail: the user picks folders, a time frame and says what can go; the quick model reads each
// message's sender, subject, date and first lines in batches and names those that fit, with a reason; the user looks
// them over, grouped by reason, before they go to Trash. The next run starts where this one ended.

/** @typedef {import('../dispatch').Dispatch} Dispatch */
/** @typedef {import('../dispatch').Values} Values */
/** @typedef {import('../../server/api/mail.js').Summary} Summary */
/** @typedef {{ command: string; title: string; folders: string; days: string; what: string; usual: string; check: string; count: (n: number, cost: string) => string; more: string; about: (dollars: string) => string; checking: string; review: (n: number) => string; trash: (n: number) => string; none: string; noAi: string }} Words */

const BATCH = 40
const AT_ONCE = 4
const SNIPPET = 160
// Rough tokens for the cost shown before a run: per message read, per batch's instructions, per message picked.
const PER_MESSAGE = 70
const PER_BATCH = 250
const PER_PICK = 12

/** @type {Record<string, Words>} */
const WORDS = {
  en: {
    command: 'Clean up mail…',
    title: 'Clean up mail',
    folders: 'Folders',
    days: 'Days',
    what: 'What can go?',
    usual: 'Newsletters and offers I don’t read, notifications and reminders that are done with, and automatic mail that no longer matters.',
    check: 'Check',
    count: (n, cost) => `${n} ${n === 1 ? 'message' : 'messages'}${cost}`,
    more: '10,000 or more messages; pick fewer folders or days',
    about: (dollars) => ` · about $${dollars}`,
    checking: 'Checking your mail…',
    review: (n) => `${n} ${n === 1 ? 'message' : 'messages'} to delete`,
    trash: (n) => `Move ${n} to Trash`,
    none: 'Nothing there fits.',
    noAi: 'Clean up mail needs AI. Settings → AI turns it on.',
  },
  de: {
    command: 'E-Mails aufräumen…',
    title: 'E-Mails aufräumen',
    folders: 'Ordner',
    days: 'Tage',
    what: 'Was kann weg?',
    usual: 'Newsletter und Angebote, die ich nicht lese, erledigte Benachrichtigungen und Erinnerungen und automatische E-Mails, die keine Rolle mehr spielen.',
    check: 'Prüfen',
    count: (n, cost) => `${n.toLocaleString('de')} ${n === 1 ? 'E-Mail' : 'E-Mails'}${cost}`,
    more: '10.000 E-Mails oder mehr; wähle weniger Ordner oder Tage',
    about: (dollars) => ` · etwa ${dollars.replace('.', ',')} $`,
    checking: 'Deine E-Mails werden geprüft…',
    review: (n) => `${n} ${n === 1 ? 'E-Mail' : 'E-Mails'} zum Löschen`,
    trash: (n) => `${n} in den Papierkorb`,
    none: 'Nichts davon passt.',
    noAi: 'E-Mails aufräumen braucht KI. Einstellungen → KI schaltet sie ein.',
  },
}

const SYSTEM = `You help someone clear out their mailbox. They say in their own words which mail can go. You are shown messages, one per line: its number, sender, subject, date, flags and first words.
Answer one line for each message that clearly fits what they said: its number, a |, and a short reason of two to four words in the language they wrote in, the same words for messages that go for the same reason. Leave out every message you are unsure of: a message wrongly kept costs nothing, one wrongly deleted may cost a lot. Write nothing else.`

/** @param {Date} date */
const dayOf = (date) => date.toISOString().slice(0, 10)
/** @param {string} day */
const nextDay = (day) => dayOf(new Date(Date.parse(day) + 86_400_000))
/** @param {number} n */
const monthsAgo = (n) => {
  const date = new Date()
  date.setMonth(date.getMonth() - n)
  return dayOf(date)
}

/** @param {Dispatch} dispatch */
export default (dispatch) => {
  const words = () => WORDS[dispatch.language()] ?? WORDS.en
  dispatch.commands.add({ id: 'clean-up', label: words().command, run: () => cleanUp(dispatch, words()) })
}

/** @param {Dispatch} dispatch @param {Words} w */
async function cleanUp(dispatch, w) {
  if (!dispatch.ai.ready()) return dispatch.ui.toast(w.noAi)
  const [accounts, folders, kept] = await Promise.all([dispatch.accounts.list(), dispatch.folders.list(), dispatch.data.load()])
  const last = /** @type {{ until?: string; what?: string; folders?: string[] }} */ (kept ?? {})
  /** @param {string} id */
  const nameOf = (id) => {
    const account = accounts.find((a) => a.id === id)
    return account?.label || account?.email || id
  }
  const options = folders.flatMap(({ accountId, folders }) =>
    folders.filter((f) => !['drafts', 'trash', 'sent', 'junk', 'spam'].includes(f.role ?? '')).map((f) => ({ value: `${accountId}\t${f.path}`, label: f.name, group: nameOf(accountId), inbox: f.role === 'inbox' })),
  )
  const stillThere = last.folders?.filter((f) => options.some((o) => o.value === f))

  /** @type {Map<string, Promise<{ messages: Summary[]; more: boolean }>>} */
  const listed = new Map()
  /** @param {string} folder @param {string} since @param {string} until */
  const listOf = (folder, since, until) => {
    const key = `${folder}\t${since}\t${until}`
    let list = listed.get(key)
    if (!list) {
      const [accountId, path] = folder.split('\t')
      list = dispatch.mail.list(accountId, path, `after:${since} before:${nextDay(until)}`)
      listed.set(key, list)
    }
    return list
  }
  /** @param {Values} values */
  const chosen = (values) => /** @type {string[]} */ (values.folders)
  /** @param {Values} values */
  const messagesOf = async (values) => {
    const [since, until] = values.days
    const lists = await Promise.all(chosen(values).map((f) => listOf(f, since, until)))
    // On Gmail a message is in every folder it has the label of.
    const messages = [...new Map(lists.flatMap((l) => l.messages).map((m) => [m.messageId ?? m.id, m])).values()].sort((a, b) => b.date.localeCompare(a.date))
    return { messages, more: lists.some((l) => l.more) }
  }

  const values = await dispatch.ui.form({
    title: w.title,
    action: w.check,
    fields: [
      { id: 'folders', kind: 'choices', label: w.folders, value: stillThere?.length ? stillThere : options.filter((o) => o.inbox).map((o) => o.value), options, required: true },
      { id: 'days', kind: 'days', label: w.days, value: [last.until ?? monthsAgo(3), dayOf(new Date())] },
      { id: 'what', kind: 'text', label: w.what, value: last.what ?? w.usual, required: true },
    ],
    note: async (v) => {
      if (!chosen(v).length) return ''
      const { messages, more } = await messagesOf(v)
      if (more) return w.more
      const n = messages.length
      const cost = n ? await dispatch.ai.cost({ input: n * PER_MESSAGE + Math.ceil(n / BATCH) * PER_BATCH, output: n * PER_PICK, quick: true }).catch(() => null) : null
      return w.count(n, cost == null ? '' : w.about(cost < 0.01 ? '0.01' : cost.toFixed(2)))
    },
  })
  if (!values) return
  const what = String(values.what).trim()
  const asked = { what, folders: chosen(values) }
  await dispatch.data.save({ ...last, ...asked })

  const { messages } = await messagesOf(values)
  const progress = dispatch.ui.progress(w.checking)
  const ask = (/** @type {Summary[]} */ batch) => dispatch.ai.answer({ system: SYSTEM, prompt: promptOf(what, batch), quick: true, accounts: [...new Set(batch.map((m) => m.accountId))] })
  let picked
  try {
    picked = await picksOf(messages, ask, progress.step, progress.signal)
  } finally {
    progress.close()
  }
  if (progress.signal.aborted) return

  const several = new Set(picked.map((p) => p.message.accountId)).size > 1
  const rows = picked.map(({ message: m, reason }) => ({
    id: m.id,
    title: m.subject || '—',
    detail: [m.from.name || m.from.address, new Date(m.date).toLocaleDateString(dispatch.language()), several && nameOf(m.accountId)].filter(Boolean).join(' · '),
    group: reason,
  }))
  const byId = new Map(picked.map((p) => [p.message.id, p.message]))
  const read = (/** @type {string} */ id) => dispatch.mail.read(/** @type {Summary} */ (byId.get(id)))
  const ids = await dispatch.ui.review({ title: w.review(rows.length), rows, action: w.trash, empty: w.none, read })
  if (ids === null && rows.length) return
  await dispatch.data.save({ ...asked, until: values.days[1] })
  if (ids?.length) await dispatch.mail.trash(picked.map((p) => p.message).filter((m) => ids.includes(m.id)))
}

/**
 * What the model picks of `messages`, in their order, asking `ask` for a batch at a time, a few at once, and telling
 * `step` how many are done after each; a batch that fails is asked once more. Nothing more is asked once `signal` aborts
 * or a batch fails twice, and that failure is thrown once the batches still out have answered.
 * @param {Summary[]} messages @param {(batch: Summary[]) => Promise<string>} ask @param {(done: number, total: number) => void} step @param {AbortSignal} signal
 */
export async function picksOf(messages, ask, step, signal) {
  /** @type {{ message: Summary; reason: string }[]} */
  const picked = []
  let next = 0
  let done = 0
  /** @type {unknown[]} */
  const failures = []
  step(0, messages.length)
  const asking = async () => {
    while (next < messages.length && !signal.aborted && !failures.length) {
      const batch = messages.slice(next, (next += BATCH))
      try {
        const answer = await ask(batch).catch(() => ask(batch))
        if (failures.length) return
        picked.push(...picksIn(answer, batch))
        step((done += batch.length), messages.length)
      } catch (error) {
        failures.push(error)
      }
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, asking))
  if (failures.length) throw failures[0]
  return picked.sort((a, b) => messages.indexOf(a.message) - messages.indexOf(b.message))
}

/** @param {string} what @param {Summary[]} batch */
export const promptOf = (what, batch) =>
  `What can go: ${what}\n\n` +
  batch
    .map((m, i) => {
      const flags = [m.seen ? 'read' : 'unread', m.starred && 'starred', m.bulk && 'bulk', m.answered && 'answered', m.files?.length && 'files'].filter(Boolean).join(',')
      const from = m.from.name ? `${m.from.name} <${m.from.address}>` : m.from.address
      return `${i + 1} | ${from} | ${m.subject.replace(/\s+/g, ' ')} | ${m.date.slice(0, 10)} | ${flags} | ${m.snippet.replace(/\s+/g, ' ').slice(0, SNIPPET)}`
    })
    .join('\n')

/** The messages the model named, by their number in `batch`, each once, with its reason. @param {string} text @param {Summary[]} batch */
export function picksIn(text, batch) {
  const seen = new Set()
  return text.split('\n').flatMap((line) => {
    const [, number, reason] = line.match(/^\s*(\d+)\s*\|\s*(.+?)\s*$/) ?? []
    const message = batch[Number(number) - 1]
    if (!message || seen.has(message)) return []
    seen.add(message)
    return [{ message, reason }]
  })
}
