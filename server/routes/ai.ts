import { findAccount, getAccount } from '../accounts/accounts.ts'
import * as ai from '../ai/ai.ts'
import { askMail, searchesFor } from '../ai/ask.ts'
import { understood } from '../ai/said.ts'
import * as cache from '../mail/cache.ts'
import * as cached from '../mail/cacheReading.ts'
import { ID as FEEDS_ID } from '../feeds/store.ts'
import * as log from '../log.ts'
import { sourceOf } from '../mail/sources.ts'
import { keyOf, readText, suggestingTasks, summarizing, tasksIn, textOf } from '../ai/summary.ts'
import { byApple, translate } from '../ai/translate.ts'
import * as appleTranslation from '../translation/apple.ts'
import { writing } from '../ai/write.ts'
import { t } from '../text/words.ts'
import { failsWith, streamed, type Context } from './shared.ts'
import type { App, WriteRequest } from '../api/ai.js'

/** Routes for AI: settings, writing, summaries, translating, task suggestions, and asking the mail. */
export function aiRoutes(app: App, { desktop, withTaskMail }: Context) {
  // Settings → AI: provider, key, model and what may be sent (ai.ts).
  app.put('/api/ai', (req, res) => res.json(ai.change(req.body)))

  // The models the key may use (which shows it works), with their names and the model families.
  app.post('/api/ai/check', async (req, res) => res.json({ models: await failsWith(400, ai.models), ...ai.catalog() }))

  // Write with AI (⌘J in the composer): the model rewrites the draft or the selected part of it (write.ts).
  app.post('/api/ai/write', async (req, res) => {
    const draft: Partial<WriteRequest> = req.body ?? {}
    const account = getAccount(String(draft.accountId))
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
      if (found) draft.original = await textOf(sourceOf(holder), { accountId: holder, folder: found.folder, uid: found.uid }, 20_000).catch(() => '')
    }
    const me = { name: account.name, email: draft.from || account.email }
    await streamed(res, 'ai: could not write', async (say, signal) => {
      for await (const text of ai.ask({ ...writing(draft, me, ai.state().style), feature: 'write' }, signal))
        say({ text })
    })
  })

  // A summary of a conversation (⌘J while reading), or the answer to a question about it (summary.ts). A summary is
  // cached and returned again with `kept` until the conversation gets another message.
  app.post('/api/ai/summary', async (req, res) => {
    const { items = [], subject = '', question = '', before = [] } = req.body ?? {}
    if (!items.length) return res.status(400).json({ error: t('There is no conversation to summarize.') })
    const owner = ai.ownerOf(items)
    const key = keyOf(items)
    await streamed(res, 'ai: could not summarize', async (say, signal) => {
      const kept = !question.trim() && cache.summaryOf(owner.id, key)
      if (kept) return say({ text: kept, kept: true })
      const messages = await Promise.all(items.map(async (m) => ({ ...m, text: await readText(m) })))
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
    if (accountId !== FEEDS_ID && !findAccount(accountId)) return res.status(400).json({ error: t('That account no longer exists.') })
    const apple = await byApple()
    if (!apple) ai.allow(String(accountId))
    await streamed(res, 'ai: could not translate', (say, signal) => translate({ accountId: String(accountId), texts, language, from, apple }, say, signal))
  })

  app.post('/api/translate/download', async (req, res) => {
    const { from, to } = req.body ?? {}
    if (!from || !to) return res.status(400).json({ error: t('Say which languages to download.') })
    res.json({ installed: await appleTranslation.download(from, to, (await desktop?.frontWindow?.()) ?? null) })
  })

  app.post('/api/ai/answer', async (req, res) => {
    const { system, prompt, quick = false, accounts } = req.body
    for (const id of accounts) ai.allow(id)
    res.json({ text: await ai.answer({ system: String(system), prompt: String(prompt), quick, feature: 'extension' }) })
  })

  app.post('/api/ai/cost', async (req, res) => {
    res.json({ cost: await ai.costFor({ input: Number(req.body.input), output: Number(req.body.output) }, req.body.quick) })
  })

  // Suggests tasks from a conversation (⌘J → Suggest tasks) as [{ title, due }], for the user to accept or not (summary.ts).
  app.post('/api/ai/tasks', async (req, res) => {
    const { items = [], subject = '' } = req.body ?? {}
    if (!items.length) return res.status(400).json({ error: t('There is no conversation to find tasks in.') })
    const owner = ai.ownerOf(items)
    const messages = await Promise.all(items.map(async (m) => ({ ...m, text: await readText(m) })))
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
    ai.allow()
    const searching = { accounts: ai.readable(), expand: withTaskMail, languages: req.acceptsLanguages() }
    await streamed(res, 'ai: could not ask', (say, signal) => askMail(question, say, { ...searching, signal }))
  })

  // Search in plain words (`?` plus words in the search field), turned into one search in Dispatch's query syntax that
  // the model writes from the results of the searches it tries (searchesFor). With AI off, or its provider unreachable,
  // said.ts interprets the words locally instead.
  app.post('/api/ai/query', async (req, res) => {
    const text = String(req.body?.text ?? '')
    if (!ai.state().ready) return res.json({ query: understood(text).query, by: 'words' })
    try {
      const [query] = await searchesFor(text, { accounts: ai.readable(), expand: withTaskMail, languages: req.acceptsLanguages() })
      res.json({ query: query ?? understood(text).query, by: 'ai' })
    } catch (error) {
      log.warn('ai: could not turn words into a search', { error })
      res.json({ query: understood(text).query, by: 'words' })
    }
  })
}
