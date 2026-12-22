import { describe, expect, test } from 'bun:test'
import { checkCode } from '../src/checks'
import { AiError, aiStatus, callAi, envAiProviders, envKeyFor } from '../src/ai'
import { detectPowerShell } from '../src/workspace'

const shell = detectPowerShell(process.cwd())

describe('syntax checks', () => {
  test('JavaScript syntax is checked with Bun', async () => {
    const bad = await checkCode('app.js', 'const a = ;\n', shell)
    expect(bad.checked).toBe(true)
    expect(bad.language).toBe('JavaScript')
    expect(bad.diagnostics.length).toBe(1)
    expect(bad.diagnostics[0].line).toBe(1)
    expect(bad.diagnostics[0].message.length).toBeGreaterThan(3)

    const good = await checkCode('app.js', 'const a = 1;\nconsole.log(a);\n', shell)
    expect(good.checked).toBe(true)
    expect(good.diagnostics).toEqual([])
  })

  test('TypeScript syntax is checked', async () => {
    const bad = await checkCode('app.ts', 'const n: number = ;\n', shell)
    expect(bad.checked).toBe(true)
    expect(bad.language).toBe('TypeScript')
    expect(bad.diagnostics.length).toBe(1)
  })

  test('JSON problems include a line and column', async () => {
    const bad = await checkCode('data.json', '{\n  "a": 1,\n}\n', shell)
    expect(bad.checked).toBe(true)
    expect(bad.diagnostics.length).toBe(1)
    expect(bad.diagnostics[0].line).toBeGreaterThanOrEqual(1)
    const good = await checkCode('data.json', '{"a": 1}', shell)
    expect(good.diagnostics).toEqual([])
  })

  test('Python syntax is checked with Python ast when installed', async () => {
    if (!Bun.which('python3') && !Bun.which('python')) return
    const bad = await checkCode('main.py', 'def greet(name)\n    print(name)\n', shell)
    expect(bad.checked).toBe(true)
    expect(bad.diagnostics.length).toBe(1)
    expect(bad.diagnostics[0].line).toBe(1)
    const good = await checkCode('main.py', 'def greet(name):\n    print(name)\n', shell)
    expect(good.checked).toBe(true)
    expect(good.diagnostics).toEqual([])
  })

  test.skipIf(!shell.available)('PowerShell syntax is checked with the real parser', async () => {
    const bad = await checkCode('script.ps1', 'if ($true) {\n  Write-Output "hi"\n', shell)
    expect(bad.checked).toBe(true)
    expect(bad.diagnostics.length).toBeGreaterThan(0)
    expect(bad.diagnostics[0].message.toLowerCase()).toContain('missing closing')
    const good = await checkCode('script.ps1', 'if ($true) {\n  Write-Output "hi"\n}\n', shell)
    expect(good.checked).toBe(true)
    expect(good.diagnostics).toEqual([])
  })

  test('plain text files are not checked', async () => {
    const result = await checkCode('notes.txt', 'anything (', shell)
    expect(result.checked).toBe(false)
    expect(result.diagnostics).toEqual([])
  })
})

describe('AI provider configuration', () => {
  test('finds provider keys from the environment without showing values', () => {
    const env = { OPENAI_API_KEY: 'sk-test', GROQ_API_KEY: 'gsk-test' }
    expect(envKeyFor('openai', env)).toBe('sk-test')
    expect(envAiProviders(env).sort()).toEqual(['groq', 'openai'])
    const status = aiStatus()
    expect(status.providers.openai.label).toBe('OpenAI')
    expect(status.providers.anthropic.needsKey).toBe(true)
    expect(status.providers.ollama.needsKey).toBe(false)
    expect(JSON.stringify(status)).not.toContain('sk-test')
  })

  test('asks for a key before calling a provider that needs one', async () => {
    await expect(callAi({ provider: 'openai', messages: [{ role: 'user', content: 'hi' }] }, {})).rejects.toThrow(AiError)
    await expect(callAi({ provider: 'nope', messages: [{ role: 'user', content: 'hi' }] }, {})).rejects.toThrow(/Unknown AI provider/)
    await expect(callAi({ provider: 'ollama', messages: [] }, {})).rejects.toThrow(/at least one message/)
  })
})
