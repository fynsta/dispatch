import { getAccount, listAccounts } from '../accounts/accounts.ts'
import { settings } from '../settings.ts'
import * as ai from '../ai/ai.ts'
import {
  FOLLOWS,
  MORE,
  MORE_EVENTS,
  answering,
  contextOf,
  eventsFound,
  followUps,
  following,
  found,
  querying,
  queriesIn,
  refining,
} from '../ai/ask.ts'
import { understood } from '../ai/said.ts'
import * as cache from '../mail/cache.ts'
import * as calendars from '../calendar/calendars.ts'
import * as log from '../log.ts'
import * as mail from '../mail/mail.ts'
import { sourceOf } from '../mail/sources.ts'
import { keyOf, suggestingTasks, summarizing, tasksIn, textOf } from '../ai/summary.ts'
import { TRANSLATE_LIMIT, translating } from '../ai/translate.ts'
import { writing } from '../ai/write.ts'
import { t } from '../words.ts'
import { linesOf } from './shared.ts'

export type MailAccount = import('../mail/imap.ts').MailAccount
export type Summary = import('../api/mail.js').Summary
export type Person = import('../api/mail.js').Person

/**
 * AI: its settings, writing, summaries, translating, suggesting tasks, and asking the mail.
 */
export function aiRoutes(app: import('../api/ai.js').App, { calendarOn, tried, withTaskMail }: import('./shared.ts').Context) {
  // Settings → AI: the provider, its key, the model and what may be sent; see ai.ts.
  app.put('/api/ai', (req, res) => res.json(ai.change(req.body)))

  // The models the key may use, which shows that it works, with their names and the families that stand for them.
  app.post('/api/ai/check', async (req, res) => {
    try {
      res.json({ models: await ai.models(), ...ai.catalog() })
    } catch (error) {
      res.status(400).json({ error: (error as Error).message })
    }
  })

  /**
   * Answers with what `work(stop, say)` says, a line of JSON each: { text } as the model writes, what else it `say`s, such
   * as the messages an answer comes from, and { error } if it fails on the way. Closing the request, as Esc does, stops it.
   */
  async function streamed(res: import('../api/routes.js').Res<unknown, import('../api/ai.js').StreamPart>, feature: string, work: (signal: AbortSignal, say: (part: import('../api/ai.js').StreamPart) => void) => Promise<unknown>) {
    const stop = new AbortController()
    res.on('close', () => stop.abort())
    res.type('application/x-ndjson')
    const say = linesOf(res)
    try {
      await work(stop.signal, say)
    } catch (error) {
      if (!stop.signal.aborted) (log.warn(`ai: could not ${feature}`, { error }), say({ error: (error as Error).message }))
    }
    res.end()
  }

  /**
   * Answers that AI cannot be asked, in words, with the status the error carries: 409 where Settings → AI must change first.
   */
  const refuse = (res: import('../api/routes.js').Res<unknown, any>, error: unknown) => {
    const { status, message } = (error as Error & { status?: number })
    return res.status(status ?? 400).json({ error: message })
  }

  // Write with AI, ⌘J in the composer: the draft, or the part of it selected, as the model writes it; see write.js.
  app.post('/api/ai/write', async (req, res) => {
    const draft: Partial<import('../api/ai.js').WriteRequest> = req.body ?? {}
    let account
    try {
      account = getAccount(String(draft.accountId))
      ai.allow(account.id)
      // What a reply or forward quotes is the mail it answers: of an account left out, it is not sent from another.
      const left = new Set(ai.state().left)
      for (const id of [draft.inReplyTo, draft.forwarding]) {
        const holders = id ? cache.accountsWith(String(id)) : []
        if (holders.length && holders.every((holder) => left.has(holder))) ai.allow(holders[0])
      }
      // Without a quote in the draft, as with plain-text mail and no signature to tell it by, the reply is given the mail
      // it answers (or the forward the mail it passes on) from the copy on this Mac, in an account that may be read.
      const id = draft.inReplyTo || draft.forwarding
      if (id && !draft.quote && !draft.original) {
        const holder = cache.accountsWith(String(id)).find((a) => !left.has(a))
        const found = holder && cache.withMessageId(holder, String(id))
        if (found)
          draft.original = await textOf(
            sourceOf(holder),
            { accountId: holder, folder: found.folder, uid: found.uid },
            20_000,
          ).catch(() => '')
      }
    } catch (error) {
      return refuse(res, error)
    }
    const me = { name: account.name, email: draft.from || account.email }
    await streamed(res, 'write', async (signal, say) => {
      for await (const text of ai.ask({ ...writing(draft, me, ai.state().style), feature: 'write' }, signal))
        say({ text })
    })
  })

  // A summary of a conversation, ⌘J while reading, or the answer to a question about it; see summary.js. A summary is
  // kept, and said again, `kept`, until the conversation has another message.
  app.post('/api/ai/summary', async (req, res) => {
    const { items = [], subject = '', question = '', before = [] } = req.body ?? {}
    if (!items.length) return res.status(400).json({ error: t('There is no conversation to summarize.') })
    try {
      for (const id of new Set(items.map((m) => String(m.accountId)))) ai.allow(id)
    } catch (error) {
      return refuse(res, error)
    }
    const owner = listAccounts().find((a) => a.id === items[0].accountId) ?? forAi()[0] ?? { id: '', email: '' }
    const key = keyOf(items)
    await streamed(res, 'summarize', async (signal, say) => {
      const kept = !question.trim() && cache.summaryOf(owner.id, key)
      if (kept) return say({ text: kept, kept: true })
      const messages = await Promise.all(
        items.map(async (m) => ({ ...m, text: await textOf(sourceOf(m.accountId), m).catch(() => m.snippet ?? '') })),
      )
      let text = ''
      for await (const part of ai.ask(
        {
          ...summarizing({ subject, messages, question, before }, owner),
          feature: question.trim() ? 'ask about a conversation' : 'summarize',
          quick: !question.trim(),
        },
        signal,
      )) {
        text += part
        say({ text: part })
      }
      if (!question.trim() && text.trim() && !signal.aborted) cache.saveSummary(owner.id, key, text.trim())
    })
  })

  // A message in the language the user reads, ⌘K → Translate this message: its own text, without what it quotes; see
  // translate.ts.
  app.post('/api/ai/translate', async (req, res) => {
    const { item, subject = '', language = 'en' } = req.body ?? {}
    if (!item) return res.status(400).json({ error: t('There is no message to translate.') })
    try {
      ai.allow(String(item.accountId))
    } catch (error) {
      return refuse(res, error)
    }
    await streamed(res, 'translate', async (signal, say) => {
      const text = await textOf(sourceOf(item.accountId), item, TRANSLATE_LIMIT)
      if (!text.trim()) return say({ error: t('This message has no text to translate.') })
      for await (const part of ai.ask(
        { ...translating({ text, subject, language }), feature: 'translate', quick: true },
        signal,
      ))
        say({ text: part })
    })
  })

  // The tasks a conversation gives the user, ⌘J → Suggest tasks: [{ title, due }], for them to make or not; see summary.js.
  app.post('/api/ai/tasks', async (req, res) => {
    const { items = [], subject = '' } = req.body ?? {}
    if (!items.length) return res.status(400).json({ error: t('There is no conversation to find tasks in.') })
    try {
      for (const id of new Set(items.map((m) => String(m.accountId)))) ai.allow(id)
    } catch (error) {
      return refuse(res, error)
    }
    const owner = listAccounts().find((a) => a.id === items[0].accountId) ?? forAi()[0] ?? { id: '', email: '' }
    const messages = await Promise.all(
      items.map(async (m) => ({ ...m, text: await textOf(sourceOf(m.accountId), m).catch(() => m.snippet ?? '') })),
    )
    const text = await ai.answer({
      ...suggestingTasks({ subject, messages }, owner),
      feature: 'suggest tasks',
      quick: true,
      maxTokens: 1000,
    })
    res.json({ suggestions: tasksIn(text) })
  })

  // Ask your mail, ⌘J from the list: the searches the question became, the messages found ({ sources }), again with the
  // searches that followed from what those say ({ followed }), then the answer, naming them by number; see ask.js. Accounts
  // left out of AI are not searched.
  app.post('/api/ai/ask', async (req, res) => {
    const question = String(req.body?.question ?? '')
    if (!question.trim()) return res.status(400).json({ error: t('Ask something.') })
    try {
      ai.allow()
    } catch (error) {
      return refuse(res, error)
    }
    const accounts = forAi()
    const languages = req.acceptsLanguages()
    const me = accounts[0] ?? { email: '' }
    const search = (query: string) => searchMail(accounts, query)
    const searchEvents = (query: string) => calendars.search(query, new Date(), { except: ai.state().left })
    const read = (list: { summary: Summary }[]) =>
      Promise.all(
        list.map(async (h) => ({
          summary: h.summary,
          text: await textOf(sourceOf(h.summary.accountId), h.summary).catch(() => h.summary.snippet),
        })),
      )
    await streamed(res, 'ask', async (signal, say) => {
      const queries = await searchesFor(question, accounts, { many: true, signal, languages })
      const hits = await found(queries, search)
      // The events the same searches find, after the mail, as the answer numbers them.
      const events = calendarOn() ? eventsFound(queries, searchEvents) : []
      const followed: string[] = []
      const listed = () => [
        ...hits.map((h) => ({ summary: h.summary, query: h.query })),
        ...events.map((e) => ({ event: e.event, query: e.query })),
      ]
      say({ queries, sources: listed() })
      if (!hits.length && !events.length) return
      const messages = await read(hits)
      const sources = () => [...messages, ...events.map((e) => ({ event: calendars.event(e.event.id) ?? e.event }))]
      // What they say may point to more, such as a booking's code: searches that follow, while they find something new.
      const context = searchContext(accounts, languages)
      for (let round = 0; round < FOLLOWS; round++) {
        const made = [...queries, ...followed]
        const more = followUps(
          await ai.answer(
            {
              ...following(question, made, sources(), { context }),
              quick: true,
              maxTokens: 4000,
              feature: 'ask: follow',
            },
            signal,
          ),
          made,
        )
        if (!more.length) break
        followed.push(...more)
        const newHits = await found(more, search, { before: hits, most: MORE })
        const newEvents = calendarOn() ? eventsFound(more, searchEvents, { before: events, most: MORE_EVENTS }) : []
        for (const query of more)
          log.aiTrace('followed', {
            query,
            messages: newHits.filter((h) => h.query === query).length,
            events: newEvents.filter((e) => e.query === query).length,
          })
        if (!newHits.length && !newEvents.length) break
        hits.push(...newHits)
        events.push(...newEvents)
        messages.push(...(await read(newHits)))
        say({ queries, followed, sources: listed() })
      }
      log.aiTrace('answering from', { messages: hits.length, events: events.length })
      for await (const text of ai.ask({ ...answering(question, sources(), me), feature: 'ask' }, signal)) say({ text })
    })
  })

  /** The accounts AI may read, all but those left out in Settings → AI. */
  const forAi = () => {
    const left = new Set(ai.state().left)
    return listAccounts().filter((a) => !left.has(a.id))
  }

  /**
   * The mail a search finds in `accounts`, every folder but Spam and Trash unless it says in:, newest first.
   */
  const searchMail = async (accounts: MailAccount[], query: string): Promise<Summary[]> => {
    const expanded = await withTaskMail(query)
    return (
      await Promise.all(
        accounts.map((a) =>
          sourceOf(a.id)
            .search('INBOX', expanded, false)
            .then(
              (r) => r.messages ?? [],
              () => [],
            ),
        ),
      )
    )
      .flat()
      .sort((a, b) => b.date.localeCompare(a.date))
  }

  /**
   * What the model is told of the mail in `accounts` to search it (ask.js `contextOf`): whom they have most mail with,
   * from the copy on this Mac, but in Spam, Trash and Drafts; their own folders; the calendars shown; the saved searches.
   */
  function searchContext(accounts: MailAccount[], preferred: string[] = []) {
    const own: Set<string | undefined> = new Set(accounts.map((a) => a.email.toLowerCase()))
    const people: Map<string, { name: string; address: string; count: number }> = new Map()
    const count = (p: Person | undefined) => {
      const address = p?.address?.toLowerCase()
      if (!address || own.has(address)) return
      const known = people.get(address) ?? { name: '', address, count: 0 }
      if (!known.name && p?.name?.trim()) known.name = p.name.trim()
      known.count++
      people.set(address, known)
    }
    const folders: string[] = []
    for (const account of accounts) {
      const listed = cache.folderList(account.id) ?? []
      folders.push(...listed.filter((f) => !f.role).map((f) => f.path))
      const skip = listed.filter((f) => ['spam', 'trash', 'drafts'].includes(f.role ?? '')).map((f) => f.path)
      for (const m of cache.correspondence(account.id, skip))
        own.has(m.from?.address?.toLowerCase()) ? m.to.forEach(count) : count(m.from)
    }
    return contextOf({
      me: accounts.map((a) => ({ name: a.name, email: a.email })),
      languages: [settings().language, ...(settings().voice?.languages ?? []), ...preferred].filter(
        (tag) => tag && tag !== 'system',
      ),
      people: [...people.values()].sort((a, b) => b.count - a.count),
      folders,
      calendars: calendarOn()
        ? calendars
            .list()
            .filter((c) => !c.hidden && !ai.state().left.includes(c.source))
            .map((c) => c.name)
        : [],
      searches: (settings().searches ?? []).map((s: import('../api/settings.js').SavedSearch) => ({ name: s.name, query: s.query })),
    })
  }

  /**
   * The searches for what someone wants, in two rounds with the quick model (see ask.js): searches to try, which run on
   * the mail of `accounts` and the calendars, and then, from what they found, the ones to keep: one, or with `many` up to three.
   */
  async function searchesFor(question: string, accounts: MailAccount[], { many = false, signal, languages = [] }: { many?: boolean; signal?: AbortSignal; languages?: string[] } = {}) {
    const context = searchContext(accounts, languages)
    // A few lines of searches, but models that think first (Claude 5's, Gemini's, OpenAI's reasoning ones) count their
    // thinking against this too, and with too little write nothing.
    const asked = { quick: true, maxTokens: 4000 }
    const tries = queriesIn(
      await ai.answer(
        {
          ...querying(question, { context, reading: understood(question).query }),
          ...asked,
          feature: many ? 'ask: search' : 'search',
        },
        signal,
      ),
    )
    log.aiTrace(many ? 'asked' : 'searched', { question })
    if (!tries.length) return []
    const tried = await Promise.all(
      tries.map(async (query) => ({
        query,
        mail: await searchMail(accounts, query),
        events: calendarOn() ? calendars.search(query, new Date(), { except: ai.state().left }) : [],
      })),
    )
    for (const { query, mail, events } of tried)
      log.aiTrace('tried', { query, messages: mail.length, events: events.length })
    const kept = queriesIn(
      await ai.answer(
        {
          ...refining(question, tried, { many, context }),
          ...asked,
          feature: many ? 'ask: search again' : 'search again',
        },
        signal,
      ),
      many,
    )
    const searches = kept.length ? kept : tries.slice(0, many ? 3 : 1)
    log.aiTrace('kept', { searches })
    return searches
  }

  // Search as you'd say it: `?` and words in the search field, as one search in Dispatch's words, which the model writes
  // from what searches it tries find (searchesFor). With AI off, or when its provider can't be reached, said.js reads the
  // words on this Mac instead.
  app.post('/api/ai/query', async (req, res) => {
    const text = String(req.body?.text ?? '')
    if (!ai.state().ready) return res.json({ query: understood(text).query, by: 'words' })
    try {
      const [query] = await searchesFor(text, forAi(), { languages: req.acceptsLanguages() })
      res.json({ query: query ?? understood(text).query, by: 'ai' })
    } catch (error) {
      log.warn('ai: could not turn words into a search', { error })
      res.json({ query: understood(text).query, by: 'words' })
    }
  })
}
