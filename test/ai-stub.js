import { createServer } from 'node:http'

/**
 * A stand-in for the AI providers, on a free port of 127.0.0.1, so tests and demos never need a real key: it speaks
 * Anthropic's Messages API (/v1/messages), OpenAI's Chat Completions (/chat/completions, as Ollama does too) and Gemini's
 * streamGenerateContent, streaming `reply(request)` a few words at a time, `pause` milliseconds apart, and lists `models`.
 * `port` is free unless given. `fail` = { status, message } answers every request with that error instead. `requests` has what came, with headers.
 */
export async function startAiStub({ reply = () => 'Hello from the stub.', models = ['stub-small', 'stub-large'], pause = 0, port = 0 } = {}) {
  const stub = { requests: [], reply, fail: null, models, pause, url: '' }
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const body = raw ? JSON.parse(raw) : null
    const path = new URL(req.url, 'http://stub').pathname
    stub.requests.push({ method: req.method, path, headers: req.headers, body })
    if (stub.fail) return res.writeHead(stub.fail.status, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { type: 'error', message: stub.fail.message } }))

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
      send({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, 'content_block_start')
      for (const word of words) (await wait(), send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: word } }, 'content_block_delta'))
      send({ type: 'content_block_stop', index: 0 }, 'content_block_stop')
      send({ type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: words.length } }, 'message_delta')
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
