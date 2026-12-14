import express from 'express'
import * as voice from '../voice/voice.ts'
import * as whisper from '../voice/whisper.ts'
import { t } from '../text/words.ts'
import { refusal } from '../refusal.ts'
import { privacyPane } from '../system/privacy.ts'
import { failsWith, linesOf, streamed, type Context } from './shared.ts'
import { routes } from '../api/voice.ts'
import { serving } from './serving.ts'
import type { Served } from '../api/contract.ts'
import type { Handler } from '../api/routes.ts'
import type { Express } from 'express'

export function voiceRoutes(server: Express, { desktop, openExternal }: Context) {
  const app = serving(server, routes)
  app.get('/api/voice', async (req, res) => {
    await voice.appleStatus()
    res.json(voice.state())
  })
  app.put('/api/voice', (req, res) => res.json(voice.change(req.body)))

  app.post('/api/voice/check', async (req, res) => res.json({ models: await failsWith(400, voice.providerModels) }))

  app.post('/api/voice/microphone', async (req, res) => {
    const microphone = desktop?.microphone ? await desktop.microphone() : 'granted'
    let recognition = null
    // SpeechAnalyzer (macOS 26) needs no speech-recognition access, only SFSpeechRecognizer does.
    if (microphone === 'granted' && voice.state().engine === 'apple') {
      const status = await voice.appleStatus()
      if (status?.engine === 'recognizer') recognition = status.authorized === 'notDetermined' ? await voice.authorize() : status.authorized
    }
    res.json({ microphone, recognition })
  })

  app.post('/api/voice/system-settings', (req, res) => {
    const pane = privacyPane(req.body.what ?? 'microphone')
    if (pane) openExternal?.(pane)
    res.json({})
  })

  app.delete('/api/voice/models/:model', (req, res) => {
    whisper.remove(req.params.model)
    res.json(voice.state())
  })

  app.post('/api/voice/download', (req, res) =>
    streamed(res, 'voice: could not download', async (say, signal) => {
      let last = 0
      await voice.download(req.body, (progress) => progress - last >= 0.01 && say({ progress: (last = progress) }), signal)
      say({ done: true })
    }),
  )

  app.post('/api/voice/listen', async (req, res) => {
    const say = linesOf(res)
    const started = voice.listen(req.body, say)
    res.type('application/x-ndjson')
    res.on('close', () => started.session.abort())
    say({ id: started.id, engine: started.engine, language: started.language })
    const reason = await started.session.ended
    say({ stopped: reason })
    res.end()
  })

  // Express's body parser is typed for Express's own request type.
  const audioBody = express.raw({ type: () => true, limit: '4mb' }) as unknown as Handler<'/api/voice/:id/audio', Served<typeof routes>['POST /api/voice/:id/audio']>
  app.post('/api/voice/:id/audio', audioBody, (req, res) => {
    const session = voice.sessionOf(req.params.id)
    if (!session) throw refusal(404, t('Dictation has stopped.'))
    if (Buffer.isBuffer(req.body) && req.body.length) session.write(req.body)
    res.json({})
  })

  app.post('/api/voice/:id/stop', (req, res) => {
    voice.sessionOf(req.params.id)?.end(req.body.reason ?? 'stopped')
    res.json({})
  })
}
