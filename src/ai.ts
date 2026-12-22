// Server-side AI proxy. The browser sends the chosen provider, model, messages
// and (optionally) the user's own API key. Keys come from the request or from
// server environment variables and are never written to disk or logs.

export class AiError extends Error {
  status: number

  constructor(message: string, status = 400) {
    super(message)
    this.name = 'AiError'
    this.status = status
  }
}

export type ChatRole = 'system' | 'user' | 'assistant'
export type ChatMessage = { role: ChatRole; content: string }

export type AiRequest = {
  provider?: string
  model?: string
  apiKey?: string
  baseUrl?: string
  messages?: unknown
  temperature?: unknown
}

export type AiProviderConfig = {
  id: string
  label: string
  envKeys: string[]
  defaultModel: string
  defaultBaseUrl: string
  needsKey: boolean
  help: string
}

export const AI_PROVIDERS: Record<string, AiProviderConfig> = {
  openai: {
    id: 'openai',
    label: 'OpenAI',
    envKeys: ['OPENAI_API_KEY'],
    defaultModel: 'gpt-4o-mini',
    defaultBaseUrl: 'https://api.openai.com/v1',
    needsKey: true,
    help: 'Uses the OpenAI API. Create a key at platform.openai.com.',
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    envKeys: ['OPENROUTER_API_KEY'],
    defaultModel: 'openrouter/auto',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    needsKey: true,
    help: 'One key for many models from different companies.',
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic (Claude)',
    envKeys: ['ANTHROPIC_API_KEY'],
    defaultModel: 'claude-sonnet-4-5',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    needsKey: true,
    help: 'Claude models are strong at coding and explanations.',
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    envKeys: ['GOOGLE_API_KEY', 'GEMINI_API_KEY'],
    defaultModel: 'gemini-3.5-flash-lite',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    needsKey: true,
    help: 'Uses a Gemini API key from Google AI Studio.',
  },
  groq: {
    id: 'groq',
    label: 'Groq',
    envKeys: ['GROQ_API_KEY'],
    defaultModel: 'llama-3.3-70b-versatile',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    needsKey: true,
    help: 'Fast open models with an OpenAI-compatible API.',
  },
  ollama: {
    id: 'ollama',
    label: 'Ollama (local models)',
    envKeys: [],
    defaultModel: 'llama3.2',
    defaultBaseUrl: 'http://127.0.0.1:11434/v1',
    needsKey: false,
    help: 'Runs models on your own machine. Start Ollama first.',
  },
  custom: {
    id: 'custom',
    label: 'Custom (OpenAI-compatible)',
    envKeys: ['CUSTOM_AI_API_KEY'],
    defaultModel: '',
    defaultBaseUrl: '',
    needsKey: false,
    help: 'Any server that speaks the OpenAI chat completions API.',
  },
}

export const MAX_AI_MESSAGES = 30
export const MAX_AI_INPUT_CHARS = 240_000

export function envKeyFor(provider: string, env: Record<string, string | undefined> = process.env): string | undefined {
  const config = AI_PROVIDERS[provider]
  if (!config) return undefined
  for (const name of config.envKeys) {
    const value = env[name]
    if (value && value.trim()) return value.trim()
  }
  return undefined
}

export function envAiProviders(env: Record<string, string | undefined> = process.env): string[] {
  return Object.values(AI_PROVIDERS)
    .filter((config) => config.envKeys.length > 0 && Boolean(envKeyFor(config.id, env)))
    .map((config) => config.id)
}

function sanitize(text: string, secret: string | undefined): string {
  let out = String(text ?? '')
  if (secret) out = out.split(secret).join('[hidden key]')
  return out.length > 1200 ? `${out.slice(0, 1200)}...` : out
}

function cleanMessages(raw: unknown): ChatMessage[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new AiError('The chat needs at least one message.', 400)
  if (raw.length > MAX_AI_MESSAGES) throw new AiError('This chat is too long. Start a new chat and try again.', 400)
  const messages: ChatMessage[] = []
  let total = 0
  for (const item of raw) {
    if (!item || typeof item !== 'object') throw new AiError('A chat message is not valid.', 400)
    const role = (item as Record<string, unknown>).role
    const content = (item as Record<string, unknown>).content
    if (role !== 'system' && role !== 'user' && role !== 'assistant') {
      throw new AiError('A chat message has an unknown role.', 400)
    }
    if (typeof content !== 'string') throw new AiError('A chat message has no text.', 400)
    total += content.length
    if (total > MAX_AI_INPUT_CHARS) throw new AiError('The chat context is too large. Close some files or start a new chat.', 413)
    messages.push({ role, content })
  }
  return messages
}

function errorMessageFromBody(text: string): string {
  try {
    const data = JSON.parse(text) as Record<string, unknown>
    const error = data.error
    if (typeof error === 'string') return error
    if (error && typeof error === 'object') {
      const message = (error as Record<string, unknown>).message
      if (typeof message === 'string') return message
    }
    const message = data.message
    if (typeof message === 'string') return message
  } catch {
    // The provider can return plain text or HTML on errors.
  }
  return text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 500)
}

function statusToAiError(status: number, detail: string, label: string): AiError {
  if (status === 401 || status === 403) {
    return new AiError(`${label} did not accept the API key. Check the key in AI settings. (${detail})`, 401)
  }
  if (status === 404) {
    return new AiError(`${label} could not find that model or address. Check the model name and base URL. (${detail})`, 404)
  }
  if (status === 429) {
    return new AiError(`${label} says the account is out of credit or sending too many requests. Wait a moment or check your plan. (${detail})`, 429)
  }
  return new AiError(`${label} returned an error (${status}). ${detail}`, 502)
}

function extractOpenAiText(data: unknown): string {
  const root = data as Record<string, unknown>
  const choices = root?.choices
  if (!Array.isArray(choices) || choices.length === 0) return ''
  const first = choices[0] as Record<string, unknown>
  const message = first?.message as Record<string, unknown> | undefined
  const content = message?.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => (part && typeof part === 'object' ? String((part as Record<string, unknown>).text ?? '') : ''))
      .join('')
  }
  if (typeof first?.text === 'string') return first.text
  return ''
}

async function postJson(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  label: string,
  secret: string | undefined,
): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    })
  } catch (error) {
    const raw = error instanceof Error ? error.message : String(error)
    if (/timeout|timed out|abort/i.test(raw)) {
      throw new AiError(`${label} took too long to answer. Try a smaller request or another model.`, 504)
    }
    throw new AiError(`PSWeb could not reach ${label}. Check the internet connection and the provider settings. (${sanitize(raw, secret)})`, 502)
  }
  const text = await response.text()
  if (!response.ok) {
    throw statusToAiError(response.status, sanitize(errorMessageFromBody(text), secret), label)
  }
  try {
    return JSON.parse(text)
  } catch {
    throw new AiError(`${label} returned a response PSWeb could not read.`, 502)
  }
}

async function callOpenAiCompatible(
  config: AiProviderConfig,
  baseUrl: string,
  model: string,
  key: string | undefined,
  messages: ChatMessage[],
  temperature: number,
): Promise<string> {
  const headers: Record<string, string> = {}
  if (key) headers.Authorization = `Bearer ${key}`
  if (config.id === 'openrouter') {
    headers['HTTP-Referer'] = 'http://localhost:3000'
    headers['X-Title'] = 'PSWeb'
  }
  const data = await postJson(
    `${baseUrl}/chat/completions`,
    headers,
    { model, messages, temperature },
    config.label,
    key,
  )
  const text = extractOpenAiText(data).trim()
  if (!text) {
    const root = data as Record<string, unknown>
    const error = root?.error as Record<string, unknown> | undefined
    if (error?.message) throw new AiError(`${config.label}: ${sanitize(String(error.message), key)}`, 502)
    throw new AiError(`${config.label} returned an empty answer. Try again or choose another model.`, 502)
  }
  return text
}

async function callAnthropic(
  config: AiProviderConfig,
  baseUrl: string,
  model: string,
  key: string,
  messages: ChatMessage[],
  temperature: number,
): Promise<string> {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n')
  const chat = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({ role: m.role, content: m.content }))
  if (chat.length === 0) throw new AiError('Add a user message first.', 400)
  const body: Record<string, unknown> = {
    model,
    max_tokens: 8000,
    messages: chat,
    temperature,
  }
  if (system) body.system = system
  const data = (await postJson(
    `${baseUrl}/messages`,
    { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body,
    config.label,
    key,
  )) as Record<string, unknown>
  const content = data?.content
  const text = Array.isArray(content)
    ? content.map((part) => (part && typeof part === 'object' ? String((part as Record<string, unknown>).text ?? '') : '')).join('').trim()
    : ''
  if (!text) throw new AiError(`${config.label} returned an empty answer. Try again or choose another model.`, 502)
  return text
}

async function callGemini(
  config: AiProviderConfig,
  baseUrl: string,
  model: string,
  key: string,
  messages: ChatMessage[],
  temperature: number,
): Promise<string> {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n')
  const chat = messages.filter((m) => m.role !== 'system')
  if (chat.length === 0) throw new AiError('Add a user message first.', 400)
  const contents = chat.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }))
  const body: Record<string, unknown> = {
    contents,
    generationConfig: { temperature, maxOutputTokens: 8000 },
  }
  if (system) body.systemInstruction = { parts: [{ text: system }] }
  const url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`
  const data = (await postJson(url, { 'x-goog-api-key': key }, body, config.label, key)) as Record<string, unknown>
  const candidates = data?.candidates
  let text = ''
  if (Array.isArray(candidates) && candidates.length > 0) {
    const content = (candidates[0] as Record<string, unknown>)?.content as Record<string, unknown> | undefined
    const parts = content?.parts
    if (Array.isArray(parts)) {
      text = parts.map((part) => (part && typeof part === 'object' ? String((part as Record<string, unknown>).text ?? '') : '')).join('').trim()
    }
  }
  if (!text) {
    const feedback = (data?.promptFeedback as Record<string, unknown> | undefined)?.blockReason
    if (feedback) throw new AiError(`${config.label} blocked the request (${String(feedback)}). Try a different question.`, 400)
    throw new AiError(`${config.label} returned an empty answer. Try again or choose another model.`, 502)
  }
  return text
}

function validateBaseUrl(value: string, config: AiProviderConfig): string {
  const trimmed = value.trim().replace(/\/+$/, '')
  if (!trimmed) throw new AiError(`${config.label} needs a base URL. Add it in AI settings.`, 400)
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    throw new AiError('The base URL is not valid. Use a full address such as https://api.openai.com/v1.', 400)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new AiError('The base URL must start with http:// or https://.', 400)
  }
  return trimmed
}

export async function callAi(request: AiRequest, env: Record<string, string | undefined> = process.env): Promise<{
  text: string
  provider: string
  model: string
}> {
  const providerId = String(request.provider ?? 'openai').trim().toLowerCase()
  const config = AI_PROVIDERS[providerId]
  if (!config) throw new AiError(`Unknown AI provider '${providerId}'. Choose a provider in AI settings.`, 400)

  const messages = cleanMessages(request.messages)
  const requestKey = typeof request.apiKey === 'string' ? request.apiKey.trim() : ''
  const key = requestKey || envKeyFor(providerId, env)
  if (config.needsKey && !key) {
    const envName = config.envKeys[0] ?? 'API key'
    throw new AiError(
      `${config.label} needs an API key. Select AI settings and add your key, or set ${envName} for the PSWeb server.`,
      400,
    )
  }

  let model = typeof request.model === 'string' && request.model.trim() ? request.model.trim() : config.defaultModel
  if (!model) throw new AiError('Add a model name in AI settings.', 400)

  const baseUrl = validateBaseUrl(
    typeof request.baseUrl === 'string' && request.baseUrl.trim() ? request.baseUrl : config.defaultBaseUrl,
    config,
  )
  const rawTemp = Number(request.temperature)
  const temperature = Number.isFinite(rawTemp) ? Math.min(Math.max(rawTemp, 0), 2) : 0.2

  let text: string
  if (providerId === 'anthropic') {
    text = await callAnthropic(config, baseUrl, model, key ?? '', messages, temperature)
  } else if (providerId === 'gemini') {
    text = await callGemini(config, baseUrl, model, key ?? '', messages, temperature)
  } else if (providerId === 'custom' && /\/messages\/?$/.test(baseUrl) && !/\/v1\/?$/.test(baseUrl)) {
    text = await callAnthropic(config, baseUrl.replace(/\/messages$/, ''), model, key ?? '', messages, temperature)
  } else {
    text = await callOpenAiCompatible(config, baseUrl, model, key, messages, temperature)
  }
  return { text, provider: providerId, model }
}

export function aiStatus() {
  const providers: Record<string, { label: string; needsKey: boolean; defaultModel: string; defaultBaseUrl: string; help: string; envKeyNames: string[]; envConfigured: boolean }> = {}
  for (const config of Object.values(AI_PROVIDERS)) {
    providers[config.id] = {
      label: config.label,
      needsKey: config.needsKey,
      defaultModel: config.defaultModel,
      defaultBaseUrl: config.defaultBaseUrl,
      help: config.help,
      envKeyNames: config.envKeys,
      envConfigured: config.envKeys.length > 0 && Boolean(envKeyFor(config.id)),
    }
  }
  return { providers, envProviders: envAiProviders() }
}
