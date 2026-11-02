import express from 'express'
import * as log from '../log.ts'
import * as voice from '../voice/voice.ts'
import * as whisper from '../voice/whisper.ts'
import { t } from '../words.ts'
import { linesOf } from './shared.ts'

/** Routes for dictation: settings, engines and models, and listening sessions. */
export function voiceRoutes(app: import('../api/voice.js').App, { desktop }: import('./shared.ts').Context) {
  // Dictation (⌘D): Settings → Writing → Dictation, its prerequisites and the sessions that transcribe the page's audio
  // (voice.ts). GET first refreshes Apple's recognition status where the helper exists.
  app.get('/api/voice', async (req, res) => {
    await voice.appleStatus()
    res.json(voice.state())
  })
  app.put('/api/voice', (req, res) => res.json(voice.change(req.body)))

  // The speech provider's models; a successful listing shows the key works.
  app.post('/api/voice/check', async (req, res) => {
    try {
      res.json({ models: await voice.providerModels() })
    } catch (error) {
      res.status(400).json({ error: (error as Error).message })
    }
  })

  // Requests microphone access (the system prompts the first time where it prompts), then, for Apple's recognition before
  // macOS 26 (SFSpeechRecognizer), speech-recognition access, which macOS also asks once; SpeechAnalyzer needs neither.
  // Each result is 'granted', 'denied', 'restricted' or 'not-determined'.
  app.post('/api/voice/microphone', async (req, res) => {
    const microphone = desktop?.microphone ? await desktop.microphone() : 'granted'
    let recognition = null
    if (microphone === 'granted' && voice.state().engine === 'apple') {
      const status = await voice.appleStatus()
      if (status?.engine === 'recognizer') recognition = status.authorized === 'notDetermined' ? await voice.authorize() : status.authorized
    }
    res.json({ microphone, recognition })
  })

  // Opens the system settings for the microphone, or (on a Mac) for speech recognition, after access was refused.
  app.post('/api/voice/system-settings', (req, res) => {
    desktop?.microphoneSettings?.(req.body?.what === 'recognition' ? 'recognition' : 'microphone')
    res.json({})
  })

  // Removes one of Whisper's models from this computer.
  app.delete('/api/voice/models/:model', (req, res) => {
    whisper.remove(req.params.model)
    res.json(voice.state())
  })

  // Downloads Whisper's model ({ model }) or Apple's model for a language ({ language }); streams { progress } lines, then { done }.
  app.post('/api/voice/download', async (req, res) => {
    const stop = new AbortController()
    res.on('close', () => stop.abort())
    res.type('application/x-ndjson')
    const say = linesOf(res)
    let last = 0
    try {
      await voice.download(req.body ?? {}, (progress) => progress - last >= 0.01 && say({ progress: (last = progress) }), stop.signal)
      say({ done: true })
    } catch (error) {
      if (!stop.signal.aborted) (log.warn('voice: could not download', { error }), say({ error: (error as Error).message }))
    }
    res.end()
  })

  // A session streams { id, engine, language }, then one line per result ({ volatile }, { final }, { notice }, { error }),
  // and { stopped } at the end. The page posts audio to /api/voice/:id/audio as it records and calls /stop when done;
  // dropping this request ends the session.
  app.post('/api/voice/listen', async (req, res) => {
    const say = linesOf(res)
    let started
    try {
      started = voice.listen(req.body ?? {}, say)
    } catch (error) {
      const refused = (error as Error & { status?: number, needs?: string })
      return res.status(refused.status ?? 400).json({ error: refused.message, ...(refused.needs && { needs: refused.needs }) })
    }
    res.type('application/x-ndjson')
    res.on('close', () => started.session.abort())
    say({ id: started.id, engine: started.engine, language: started.language })
    const reason = await started.session.ended
    say({ stopped: reason })
    res.end()
  })

  // Express's body parser is typed for Express's own request type, so cast it to the route's handler type.
  const audioBody = express.raw({ type: () => true, limit: '4mb' }) as unknown as import('../api/routes.js').Handler<'/api/voice/:id/audio', import('../api/voice.js').Routes['POST /api/voice/:id/audio']>
  app.post('/api/voice/:id/audio', audioBody, (req, res) => {
    const session = voice.sessionOf(req.params.id)
    if (!session) return res.status(404).json({ error: t('Dictation has stopped.') })
    if (Buffer.isBuffer(req.body) && req.body.length) session.write(req.body)
    res.json({})
  })

  app.post('/api/voice/:id/stop', (req, res) => {
    voice.sessionOf(req.params.id)?.end(req.body?.reason === 'silence' ? 'silence' : 'stopped')
    res.json({})
  })
}
