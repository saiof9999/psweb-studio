import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { AiError, callAi } from '../src/ai'

type Seen = { path: string; headers: Headers; body: Record<string, unknown> }
let server: ReturnType<typeof Bun.serve>
let base = ''
const seen: Seen[] = []
let mode: 'ok' | 'reject' | 'leak' = 'ok'

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const url = new URL(request.url)
      let body: Record<string, unknown> = {}
      if (request.method === 'POST') {
        try {
          body = (await request.json()) as Record<string, unknown>
        } catch {
          body = {}
        }
      }
      seen.push({ path: url.pathname, headers: request.headers, body })
      if (mode === 'reject') {
        return Response.json({ error: { message: 'Invalid test key' } }, { status: 401 })
      }
      if (mode === 'leak') {
        return Response.json({ error: { message: 'Provider said no to sk-secret-value' } }, { status: 401 })
      }
      if (url.pathname === '/v1/chat/completions') {
        return Response.json({ choices: [{ message: { role: 'assistant', content: 'openai-like reply' } }] })
      }
      if (url.pathname === '/v1/messages') {
        return Response.json({ content: [{ type: 'text', text: 'claude reply' }] })
      }
      if (url.pathname === '/v1beta/models/gemini-2.5-flash:generateContent') {
        return Response.json({ candidates: [{ content: { parts: [{ text: 'gemini reply' }] } }] })
      }
      return Response.json({ error: { message: 'not found' } }, { status: 404 })
    },
  })
  base = `http://127.0.0.1:${server.port}`
})

afterAll(() => {
  server.stop(true)
})

beforeEach(() => {
  seen.length = 0
  mode = 'ok'
})

describe('AI provider calls', () => {
  test('calls an OpenAI-compatible provider with the user key and model', async () => {
    const result = await callAi(
      {
        provider: 'openai',
        model: 'gpt-test',
        apiKey: 'sk-user',
        baseUrl: `${base}/v1`,
        messages: [
          { role: 'system', content: 'You are a test.' },
          { role: 'user', content: 'Hello' },
        ],
      },
      {},
    )
    expect(result.text).toBe('openai-like reply')
    expect(result.provider).toBe('openai')
    expect(result.model).toBe('gpt-test')
    const call = seen[0]
    expect(call.path).toBe('/v1/chat/completions')
    expect(call.headers.get('authorization')).toBe('Bearer sk-user')
    expect(call.body.model).toBe('gpt-test')
    expect((call.body.messages as unknown[]).length).toBe(2)
  })

  test('uses a server environment key when the request has no key', async () => {
    const result = await callAi(
      {
        provider: 'openai',
        baseUrl: `${base}/v1`,
        messages: [{ role: 'user', content: 'Hello' }],
      },
      { OPENAI_API_KEY: 'sk-server' },
    )
    expect(result.text).toBe('openai-like reply')
    expect(seen[0].headers.get('authorization')).toBe('Bearer sk-server')
  })

  test('calls Anthropic with its own headers and system field', async () => {
    const result = await callAi(
      {
        provider: 'anthropic',
        model: 'claude-test',
        apiKey: 'sk-ant',
        baseUrl: `${base}/v1`,
        messages: [
          { role: 'system', content: 'System rules' },
          { role: 'user', content: 'Hello Claude' },
        ],
      },
      {},
    )
    expect(result.text).toBe('claude reply')
    const call = seen[0]
    expect(call.path).toBe('/v1/messages')
    expect(call.headers.get('x-api-key')).toBe('sk-ant')
    expect(call.headers.get('anthropic-version')).toBeTruthy()
    expect(call.body.system).toBe('System rules')
    expect((call.body.messages as Array<Record<string, unknown>>).length).toBe(1)
  })

  test('calls Gemini with the key header and system instruction', async () => {
    const result = await callAi(
      {
        provider: 'gemini',
        model: 'gemini-2.5-flash',
        apiKey: 'gem-key',
        baseUrl: `${base}/v1beta`,
        messages: [
          { role: 'system', content: 'System rules' },
          { role: 'user', content: 'Hello Gemini' },
        ],
      },
      {},
    )
    expect(result.text).toBe('gemini reply')
    const call = seen[0]
    expect(call.path).toBe('/v1beta/models/gemini-2.5-flash:generateContent')
    expect(call.headers.get('x-goog-api-key')).toBe('gem-key')
    expect(call.body.systemInstruction).toBeTruthy()
  })

  test('turns provider errors into friendly messages and hides the key', async () => {
    mode = 'reject'
    await expect(
      callAi(
        {
          provider: 'openai',
          apiKey: 'sk-secret-value',
          baseUrl: `${base}/v1`,
          messages: [{ role: 'user', content: 'Hello' }],
        },
        {},
      ),
    ).rejects.toThrow(/did not accept the API key/)

    mode = 'leak'
    try {
      await callAi(
        {
          provider: 'openai',
          apiKey: 'sk-secret-value',
          baseUrl: `${base}/v1`,
          messages: [{ role: 'user', content: 'Hello' }],
        },
        {},
      )
      throw new Error('The call should have failed.')
    } catch (error) {
      expect(error).toBeInstanceOf(AiError)
      const message = (error as Error).message
      expect(message).not.toContain('sk-secret-value')
      expect(message).toContain('[hidden key]')
    }
  })

  test('rejects bad base URLs and too-large chat context', async () => {
    await expect(
      callAi(
        {
          provider: 'custom',
          model: 'test-model',
          apiKey: 'x',
          baseUrl: 'ftp://example.test/v1',
          messages: [{ role: 'user', content: 'Hello' }],
        },
        {},
      ),
    ).rejects.toThrow(/must start with http/)

    const huge = 'a'.repeat(250000)
    await expect(
      callAi(
        {
          provider: 'openai',
          apiKey: 'x',
          baseUrl: `${base}/v1`,
          messages: [{ role: 'user', content: huge }],
        },
        {},
      ),
    ).rejects.toThrow(/too large/)
    expect(seen.length).toBe(0)
  })
})
