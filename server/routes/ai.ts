import { findAccount } from '../accounts/accounts.ts'
import * as ai from '../ai/ai.ts'
import { askMail, searchOf } from '../ai/ask.ts'
import * as cache from '../mail/cache.ts'
import { FEEDS } from '../mail/listed.ts'
import { keyOf, suggestingTasks, summarizing, tasksIn, withTexts } from '../ai/summary.ts'
import { pickedTranslator, translate } from '../translation/translate.ts'
import * as appleTranslation from '../translation/apple.ts'
import { writingFor } from '../ai/write.ts'
import { refusal } from '../refusal.ts'
import { t } from '../text/words.ts'
import { failsWith, streamed, type Context } from './shared.ts'
import type { App } from '../api/ai.js'

export function aiRoutes(app: App, { desktop, withTaskMail }: Context) {
  app.put('/api/ai', (req, res) => res.json(ai.change(req.body)))

  app.post('/api/ai/check', async (req, res) => res.json({ models: await failsWith(400, ai.models), ...ai.catalog() }))

  app.post('/api/ai/write', async (req, res) => {
    const prompt = await writingFor(req.body ?? {})
    await streamed(res, 'ai: could not write', async (say, signal) => {
      for await (const text of ai.ask({ ...prompt, feature: 'write' }, signal)) say({ text })
    })
  })

  app.post('/api/ai/summary', async (req, res) => {
    const { items = [], subject = '', question = '', before = [] } = req.body ?? {}
    if (!items.length) throw refusal(400, t('There is no conversation to summarize.'))
    const owner = ai.ownerOf(items)
    const key = keyOf(items)
    await streamed(res, 'ai: could not summarize', async (say, signal) => {
      const kept = !question.trim() && cache.summaryOf(owner.id, key)
      if (kept) return say({ text: kept, kept: true })
      const messages = await withTexts(items)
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

  app.post('/api/translate', async (req, res) => {
    const { accountId, texts, language = 'en', from } = req.body ?? {}
    if (!Array.isArray(texts) || !texts.every((text) => typeof text === 'string')) throw refusal(400, t('There is no text to translate.'))
    if (accountId !== FEEDS && !findAccount(accountId)) throw refusal(400, t('That account no longer exists.'))
    const by = await pickedTranslator()
    if (by === 'ai') ai.allow(String(accountId))
    await streamed(res, 'ai: could not translate', (say, signal) => translate({ accountId: String(accountId), texts, to: language, from, by }, say, signal))
  })

  app.post('/api/translate/download', async (req, res) => {
    const { from, to } = req.body ?? {}
    if (!from || !to) throw refusal(400, t('Say which languages to download.'))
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

  app.post('/api/ai/tasks', async (req, res) => {
    const { items = [], subject = '' } = req.body ?? {}
    if (!items.length) throw refusal(400, t('There is no conversation to find tasks in.'))
    const owner = ai.ownerOf(items)
    const messages = await withTexts(items)
    const text = await ai.answer({
      ...suggestingTasks({ subject, messages }, owner),
      feature: 'suggest tasks',
      quick: true,
      maxTokens: 1000,
    })
    res.json({ suggestions: tasksIn(text) })
  })

  app.post('/api/ai/ask', async (req, res) => {
    const question = String(req.body?.question ?? '')
    if (!question.trim()) throw refusal(400, t('Ask something.'))
    ai.allow()
    const searching = { accounts: ai.readable(), expand: withTaskMail, languages: req.acceptsLanguages() }
    await streamed(res, 'ai: could not ask', (say, signal) => askMail(question, say, { ...searching, signal }))
  })

  app.post('/api/ai/query', async (req, res) => {
    res.json(await searchOf(String(req.body?.text ?? ''), { accounts: ai.readable(), expand: withTaskMail, languages: req.acceptsLanguages() }))
  })
}
