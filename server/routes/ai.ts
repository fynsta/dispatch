import { createHash, randomBytes } from 'node:crypto'
import { getAccount, listAccounts } from '../accounts/accounts.ts'
import { calendarOn, settings } from '../settings.ts'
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
import * as cached from '../mail/cacheReading.ts'
import * as calendars from '../calendar/calendars.ts'
import * as log from '../log.ts'
import { sourceOf } from '../mail/sources.ts'
import { keyOf, suggestingTasks, summarizing, tasksIn, textOf } from '../ai/summary.ts'
import { piecesOf, TRANSLATE_LIMIT, translating } from '../ai/translate.ts'
import * as appleTranslation from '../translation/apple.ts'
import { translatorOf } from '../translation/translators.ts'
import { writtenIn } from '../text/languages.ts'
import { writing } from '../ai/write.ts'
import { t } from '../text/words.ts'
import { failsWith, linesOf, type Context } from './shared.ts'
import type { MailAccount } from '../mail/imap.ts'
import type { Person, Summary } from '../api/mail.js'
import type { App, StreamPart, WriteRequest } from '../api/ai.js'
import type { Res } from '../api/routes.js'
import type { SavedSearch } from '../api/settings.js'
import * as calendarReading from '../calendar/reading.ts'
import * as copy from '../calendar/copy.ts'

/** Routes for AI: settings, writing, summaries, translating, task suggestions, and asking the mail. */
export function aiRoutes(app: App, { desktop, withTaskMail }: Context) {
  // Settings → AI: provider, key, model and what may be sent (ai.ts).
  app.put('/api/ai', (req, res) => res.json(ai.change(req.body)))

  // The models the key may use (which shows it works), with their names and the model families.
  app.post('/api/ai/check', async (req, res) => res.json({ models: await failsWith(400, ai.models), ...ai.catalog() }))

  /**
   * Streams the response as JSON lines: { text } as the model writes, anything else `work` passes to `say` (such as the
   * messages an answer is based on), and { error } if it fails midway. Closing the request (Esc) aborts the work.
   */
  async function streamed(res: Res<unknown, StreamPart>, feature: string, work: (signal: AbortSignal, say: (part: StreamPart) => void) => Promise<unknown>) {
    const stop = new AbortController()
    res.on('close', () => stop.abort())
    res.type('application/x-ndjson')
    const say = linesOf(res)
    try {
      await work(stop.signal, say)
    } catch (error) {
      if (!stop.signal.aborted) {
        const { message, download } = error as Error & { download?: string }
        log.warn(`ai: could not ${feature}`, { error })
        say({ error: message, ...(download && { download }) })
      }
    }
    res.end()
  }

  /** Responds that AI can't be used right now with the error's status and message; 409 means Settings → AI must change first. */
  const refuse = (res: Res<unknown, any>, error: unknown) => {
    const { status, message } = (error as Error & { status?: number })
    return res.status(status ?? 400).json({ error: message })
  }

  // Write with AI (⌘J in the composer): the model rewrites the draft or the selected part of it (write.ts).
  app.post('/api/ai/write', async (req, res) => {
    const draft: Partial<WriteRequest> = req.body ?? {}
    let account
    try {
      account = getAccount(String(draft.accountId))
      ai.allow(account.id)
      // A reply or forward quotes the mail it answers; if that mail is only in accounts excluded from AI, don't send it
      // via another account (`ai.allow` throws).
      const left = new Set(ai.state().left)
      for (const id of [draft.inReplyTo, draft.forwarding]) {
        const holders = id ? cached.accountsWith(String(id)) : []
        if (holders.length && holders.every((holder) => left.has(holder))) ai.allow(holders[0])
      }
      // With no quote in the draft (plain-text mail with no signature to detect it by), the model gets the mail being
      // answered (or forwarded) from the local copy, using an account AI may read.
      const id = draft.inReplyTo || draft.forwarding
      if (id && !draft.quote && !draft.original) {
        const holder = cached.accountsWith(String(id)).find((candidate) => !left.has(candidate))
        const found = holder && cached.withMessageId(holder, String(id))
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

  // A summary of a conversation (⌘J while reading), or the answer to a question about it (summary.ts). A summary is
  // cached and returned again with `kept` until the conversation gets another message.
  app.post('/api/ai/summary', async (req, res) => {
    const { items = [], subject = '', question = '', before = [] } = req.body ?? {}
    if (!items.length) return res.status(400).json({ error: t('There is no conversation to summarize.') })
    try {
      for (const id of new Set(items.map((m) => String(m.accountId)))) ai.allow(id)
    } catch (error) {
      return refuse(res, error)
    }
    const owner = listAccounts().find((account) => account.id === items[0].accountId) ?? forAi()[0] ?? { id: '', email: '' }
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

  // Translates the pieces of a message, as the window shows them, into the language the user reads, answering each by
  // its index: with Apple's translation (translation/apple.ts) or AI (translate.ts), as Settings → General picks.
  app.post('/api/translate', async (req, res) => {
    const { accountId, texts, language = 'en', from } = req.body ?? {}
    if (!Array.isArray(texts) || !texts.every((text) => typeof text === 'string')) return res.status(400).json({ error: t('There is no text to translate.') })
    if (!listAccounts().some((account) => account.id === accountId)) return res.status(400).json({ error: t('That account no longer exists.') })
    const apple = translatorOf(settings().translator, { apple: await appleTranslation.languages(), ai: ai.state().ready }) === 'apple'
    if (!apple)
      try {
        ai.allow(String(accountId))
      } catch (error) {
        return refuse(res, error)
      }
    await streamed(res, 'translate', async (signal, say) => {
      let size = 0
      const fits = texts.filter((text) => (size += text.length) <= TRANSLATE_LIMIT)
      if (!fits.some((text) => text.trim())) return say({ error: t('This message has no text to translate.') })
      const key = createHash('sha256').update([apple ? 'apple' : 'ai', from ?? '', language, ...fits].join('\u0000')).digest('hex')
      const translated = cache.translationOf(String(accountId), key) ?? []
      if (translated.length) return translated.forEach((text, index) => say({ index, text }))
      if (apple) {
        translated.push(...(await appleTranslation.translate(fits, language, from ?? writtenIn(fits.join('\n\n')))))
        translated.forEach((text, index) => say({ index, text }))
      } else {
        const tag = `t${randomBytes(4).toString('hex')}`
        const pieces = piecesOf(fits.length, tag)
        for await (const part of ai.ask({ ...translating({ texts: fits, language, tag }), feature: 'translate', quick: true }, signal))
          for (const piece of pieces(part)) (translated[piece.index] = piece.text), say(piece)
      }
      if (!signal.aborted && fits.every((_, index) => translated[index] !== undefined)) cache.saveTranslation(String(accountId), key, translated)
    })
  })

  app.post('/api/translate/download', async (req, res) => {
    const { from, to } = req.body ?? {}
    if (!from || !to) return res.status(400).json({ error: t('Say which languages to download.') })
    try {
      res.json({ installed: await appleTranslation.download(from, to, (await desktop?.frontWindow?.()) ?? null) })
    } catch (error) {
      res.status(500).json({ error: (error as Error).message })
    }
  })

  app.post('/api/ai/answer', async (req, res) => {
    const { system, prompt, quick = false, accounts } = req.body
    try {
      for (const id of accounts) ai.allow(id)
      res.json({ text: await ai.answer({ system: String(system), prompt: String(prompt), quick, feature: 'extension' }) })
    } catch (error) {
      refuse(res, error)
    }
  })

  app.post('/api/ai/cost', async (req, res) => {
    try {
      res.json({ cost: await ai.costFor({ input: Number(req.body.input), output: Number(req.body.output) }, req.body.quick) })
    } catch (error) {
      refuse(res, error)
    }
  })

  // Suggests tasks from a conversation (⌘J → Suggest tasks) as [{ title, due }], for the user to accept or not (summary.ts).
  app.post('/api/ai/tasks', async (req, res) => {
    const { items = [], subject = '' } = req.body ?? {}
    if (!items.length) return res.status(400).json({ error: t('There is no conversation to find tasks in.') })
    try {
      for (const id of new Set(items.map((m) => String(m.accountId)))) ai.allow(id)
    } catch (error) {
      return refuse(res, error)
    }
    const owner = listAccounts().find((account) => account.id === items[0].accountId) ?? forAi()[0] ?? { id: '', email: '' }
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

  // Ask your mail (⌘J from the list). Streams the searches the question became, the messages found ({ sources }), those
  // again with the follow-up searches derived from them ({ followed }), then the answer, citing sources by number
  // (ask.ts). Accounts excluded from AI aren't searched.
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
    const searchEvents = (query: string) => calendarReading.search(query, new Date(), { except: ai.state().left })
    const read = (list: { summary: Summary }[]) =>
      Promise.all(
        list.map(async (hit) => ({
          summary: hit.summary,
          text: await textOf(sourceOf(hit.summary.accountId), hit.summary).catch(() => hit.summary.snippet),
        })),
      )
    await streamed(res, 'ask', async (signal, say) => {
      const queries = await searchesFor(question, accounts, { many: true, signal, languages })
      const hits = await found(queries, search)
      // Events the same searches find, listed after the mail in the order the answer numbers them.
      const events = calendarOn() ? eventsFound(queries, searchEvents) : []
      const followed: string[] = []
      const listed = () => [
        ...hits.map((hit) => ({ summary: hit.summary, query: hit.query })),
        ...events.map((hit) => ({ event: hit.event, query: hit.query })),
      ]
      say({ queries, sources: listed() })
      if (!hits.length && !events.length) return
      const messages = await read(hits)
      const sources = () => [...messages, ...events.map((hit) => ({ event: calendarReading.event(hit.event.id) ?? hit.event }))]
      // What they say may point to more (such as a booking code): run follow-up searches while they find something new.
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
            messages: newHits.filter((hit) => hit.query === query).length,
            events: newEvents.filter((hit) => hit.query === query).length,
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

  /** The accounts AI may read: all but those left out in Settings → AI. */
  const forAi = () => {
    const left = new Set(ai.state().left)
    return listAccounts().filter((account) => !left.has(account.id))
  }

  /** The mail a search finds in `accounts` (every folder except Spam and Trash unless the query says in:), newest first. */
  const searchMail = async (accounts: MailAccount[], query: string): Promise<Summary[]> => {
    const expanded = await withTaskMail(query)
    return (
      await Promise.all(
        accounts.map((account) =>
          sourceOf(account.id)
            .search('INBOX', expanded, false)
            .then(
              (result) => result.messages ?? [],
              () => [],
            ),
        ),
      )
    )
      .flat()
      .sort((a, b) => b.date.localeCompare(a.date))
  }

  /**
   * What the model is told about the mail in `accounts` so it can search it (`contextOf` in ask.ts): who they correspond
   * with most (from the local copy, excluding Spam, Trash and Drafts), their own folders, the shown calendars and the
   * saved searches.
   */
  function searchContext(accounts: MailAccount[], preferred: string[] = []) {
    const own: Set<string | undefined> = new Set(accounts.map((account) => account.email.toLowerCase()))
    const people: Map<string, { name: string; address: string; count: number }> = new Map()
    const count = (person: Person | undefined) => {
      const address = person?.address?.toLowerCase()
      if (!address || own.has(address)) return
      const known = people.get(address) ?? { name: '', address, count: 0 }
      if (!known.name && person?.name?.trim()) known.name = person.name.trim()
      known.count++
      people.set(address, known)
    }
    const folders: string[] = []
    for (const account of accounts) {
      const listed = cached.folderList(account.id) ?? []
      folders.push(...listed.filter((folder) => !folder.role).map((folder) => folder.path))
      for (const message of cached.correspondence(account.id))
        own.has(message.from?.address?.toLowerCase()) ? message.to.forEach(count) : count(message.from)
    }
    return contextOf({
      me: accounts.map((account) => ({ name: account.name, email: account.email })),
      languages: [settings().language, ...(settings().voice?.languages ?? []), ...preferred].filter(
        (tag) => tag && tag !== 'system',
      ),
      people: [...people.values()].sort((a, b) => b.count - a.count),
      folders,
      calendars: calendarOn()
        ? copy.list()
            .filter((calendar) => !calendar.hidden && !ai.state().left.includes(calendar.source))
            .map((calendar) => calendar.name)
        : [],
      searches: (settings().searches ?? []).map((search: SavedSearch) => ({ name: search.name, query: search.query })),
    })
  }

  /**
   * Turns what someone wants into searches in two rounds with the quick model (ask.ts): first candidate searches, which
   * run on the mail of `accounts` and the calendars; then, from their results, the ones to keep: one, or with `many` up
   * to three.
   */
  async function searchesFor(question: string, accounts: MailAccount[], { many = false, signal, languages = [] }: { many?: boolean; signal?: AbortSignal; languages?: string[] } = {}) {
    const context = searchContext(accounts, languages)
    // The answer is only a few lines of searches, but models that think first (Claude 5, Gemini, OpenAI's reasoning
    // models) count their thinking against this limit too, and write nothing if it is too small.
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
        events: calendarOn() ? calendarReading.search(query, new Date(), { except: ai.state().left }) : [],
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

  // Search in plain words (`?` plus words in the search field), turned into one search in Dispatch's query syntax that
  // the model writes from the results of the searches it tries (searchesFor). With AI off, or its provider unreachable,
  // said.ts interprets the words locally instead.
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
