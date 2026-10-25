import { createServer } from 'node:http'

/**
 * A stand-in for the AI providers, on a free port of 127.0.0.1, so tests and demos never need a real key: it speaks
 * Anthropic's Messages API (/v1/messages), OpenAI's Chat Completions (/chat/completions, as Ollama does too) and Gemini's
 * streamGenerateContent, streaming `reply(request)` a few words at a time, `pause` milliseconds apart, and lists `models`.
 * For dictation it speaks OpenAI's transcription API (/audio/transcriptions), as Groq and Mistral do, and whisper.cpp's
 * server (/inference), answering `transcribe(request)`, where the request's body has the form's fields and `seconds`, how
 * long the WAV it was sent is; and GET / answers, as whisper.cpp's server does once it is ready.
 * `port` is free unless given. `fail` = { status, message } answers every request with that error instead. `requests` has what came, with headers.
 * `thinks` is how many tokens Anthropic's models think before they write, as Claude 5's do unless told not to: counted
 * against `max_tokens`, so with fewer they stop having written nothing.
 */
export async function startAiStub({ reply = () => 'Hello from the stub.', transcribe = () => 'Hello from the stub.', models = ['stub-small', 'stub-large'], pause = 0, port = 0, thinks = 0 } = {}) {
  const stub = { requests: [], reply, transcribe, fail: null, models, pause, thinks, url: '' }
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const raw = Buffer.concat(chunks)
    const path = new URL(req.url, 'http://stub').pathname
    const form = /multipart\/form-data/.test(req.headers['content-type'] ?? '')
    const body = form ? await fields(raw, req.headers['content-type']) : raw.length ? JSON.parse(raw.toString()) : null
    stub.requests.push({ method: req.method, path, headers: req.headers, body })
    if (stub.fail) return res.writeHead(stub.fail.status, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { type: 'error', message: stub.fail.message } }))
    if (req.method === 'GET' && path === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end('whisper.cpp')
    if (form) {
      if (stub.pause) await new Promise((resolve) => setTimeout(resolve, stub.pause))
      // `transcribe` may answer { status, message } to refuse this request alone.
      const text = await stub.transcribe(body)
      if (text && typeof text === 'object') return res.writeHead(text.status, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: text.message } }))
      return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ text: String(text) }))
    }

    if (req.method === 'GET' && /models$/.test(path)) {
      const listed = path.startsWith('/v1')
        ? { data: stub.models.map((id) => ({ type: 'model', id, display_name: id, created_at: '2026-01-01T00:00:00Z' })), has_more: false, first_id: null, last_id: null }
        : path.includes('beta') || req.headers['x-goog-api-key']
          ? { models: stub.models.map((id) => ({ name: `models/${id}`, supportedGenerationMethods: ['generateContent'] })) }
          : { object: 'list', data: stub.models.map((id) => ({ id, object: 'model' })) }
      return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(listed))
    }

    const words = String(stub.reply(body)).match(/\S+\s*|\s+/g) ?? []
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const send = (data, event) => res.write(`${event ? `event: ${event}\n` : ''}data: ${JSON.stringify(data)}\n\n`)
    const wait = () => stub.pause && new Promise((resolve) => setTimeout(resolve, stub.pause))
    if (path === '/v1/messages') {
      send({ type: 'message_start', message: { id: 'msg_stub', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 120, output_tokens: 1 } } }, 'message_start')
      const thought = body.thinking?.type === 'disabled' ? 0 : stub.thinks
      if (thought) {
        // Thinking whose text isn't shown, as Claude 5's is by default.
        send({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }, 'content_block_start')
        send({ type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'stub' } }, 'content_block_delta')
        send({ type: 'content_block_stop', index: 0 }, 'content_block_stop')
        if (body.max_tokens <= thought) {
          send({ type: 'message_delta', delta: { stop_reason: 'max_tokens', stop_sequence: null }, usage: { output_tokens: body.max_tokens } }, 'message_delta')
          send({ type: 'message_stop' }, 'message_stop')
          return res.end()
        }
      }
      const at = thought ? 1 : 0
      send({ type: 'content_block_start', index: at, content_block: { type: 'text', text: '' } }, 'content_block_start')
      for (const word of words) (await wait(), send({ type: 'content_block_delta', index: at, delta: { type: 'text_delta', text: word } }, 'content_block_delta'))
      send({ type: 'content_block_stop', index: at }, 'content_block_stop')
      send({ type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: thought + words.length } }, 'message_delta')
      send({ type: 'message_stop' }, 'message_stop')
    } else if (path.endsWith(':streamGenerateContent')) {
      for (const word of words) (await wait(), send({ candidates: [{ content: { role: 'model', parts: [{ text: word }] } }] }))
      send({ candidates: [{ content: { role: 'model', parts: [] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 120, candidatesTokenCount: words.length } })
    } else {
      for (const word of words) (await wait(), send({ choices: [{ index: 0, delta: { content: word } }] }))
      send({ choices: [], usage: { prompt_tokens: 120, completion_tokens: words.length } })
      res.write('data: [DONE]\n\n')
    }
    res.end()
  })
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve))
  stub.url = `http://127.0.0.1:${server.address().port}`
  stub.close = () => new Promise((resolve) => (server.closeAllConnections(), server.close(resolve)))
  return stub
}

/** A form's fields, with its file as `seconds`, how long the WAV in it lasts, and `samples`, its PCM. */
async function fields(raw, type) {
  const form = await new Response(raw, { headers: { 'content-type': type } }).formData()
  const body = {}
  for (const [name, value] of form) {
    if (typeof value === 'string') body[name] = value
    else {
      const wav = Buffer.from(await value.arrayBuffer())
      const rate = wav.readUInt32LE(24)
      body.samples = new Int16Array(wav.buffer.slice(wav.byteOffset + 44, wav.byteOffset + wav.length))
      body.seconds = (wav.length - 44) / 2 / rate
    }
  }
  return body
}
