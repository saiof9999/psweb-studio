import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const projectRoot = path.resolve(import.meta.dir, '..')
const serverEntry = path.join(projectRoot, 'src', 'server.ts')
const ACCESS_KEY = 'test-access-key-123'

type TestServer = {
  proc: ReturnType<typeof Bun.spawn>
  port: number
  workspace: string
  output: () => string
  stop: () => Promise<void>
}

const cleanups: Array<() => Promise<void> | void> = []

function tempWorkspace(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'psweb-server-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

async function freePort(): Promise<number> {
  const probe = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') })
  const port = probe.port
  probe.stop(true)
  if (!port) throw new Error('No free port was found.')
  return port
}

async function startServer(env: Record<string, string>, port: number): Promise<TestServer> {
  const workspace = env.PSWEB_WORKSPACE ?? tempWorkspace()
  let log = ''
  const proc = Bun.spawn(['bun', serverEntry], {
    cwd: projectRoot,
    env: { ...process.env, PSWEB_WORKSPACE: workspace, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const decoder = new TextDecoder()
  const collect = async (stream: ReadableStream<Uint8Array> | undefined) => {
    if (!stream) return
    for await (const chunk of stream) log += decoder.decode(chunk, { stream: true })
  }
  void collect(proc.stdout)
  void collect(proc.stderr)

  const stop = async () => {
    if (proc.exitCode === null) {
      proc.kill('SIGTERM')
      await Promise.race([proc.exited, Bun.sleep(3000)])
      if (proc.exitCode === null) proc.kill('SIGKILL')
    }
  }
  cleanups.push(stop)

  const deadline = Date.now() + 20000
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) throw new Error(`Server stopped before it was ready:\n${log}`)
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`)
      if (response.ok) return { proc, port, workspace, output: () => log, stop }
    } catch {
      // Not ready yet.
    }
    await Bun.sleep(100)
  }
  await stop()
  throw new Error(`Server did not start in time:\n${log}`)
}

async function runExpectFailure(env: Record<string, string>): Promise<{ code: number; output: string }> {
  const proc = Bun.spawn(['bun', serverEntry], {
    cwd: projectRoot,
    env: { ...process.env, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const decoder = new TextDecoder()
  let output = ''
  const collect = async (stream: ReadableStream<Uint8Array> | undefined) => {
    if (!stream) return
    for await (const chunk of stream) output += decoder.decode(chunk, { stream: true })
  }
  const readers = Promise.all([collect(proc.stdout), collect(proc.stderr)])
  const code = await Promise.race([
    proc.exited,
    Bun.sleep(8000).then(() => {
      if (proc.exitCode === null) proc.kill('SIGKILL')
      return -1
    }),
  ])
  await readers
  return { code, output }
}

describe('PSWeb app protection and isolated preview', () => {
  let app: TestServer
  let previewPort = 0
  let appOrigin = ''
  let previewOrigin = ''
  let token = ''
  let html = ''
  const keyHeaders = () => ({ 'X-PSWeb-Token': token, 'X-PSWeb-Key': ACCESS_KEY })
  const apiUrl = (route: string) => `${appOrigin}${route}`

  beforeAll(async () => {
    const port = await freePort()
    previewPort = await freePort()
    while (previewPort === port) previewPort = await freePort()
    const workspace = tempWorkspace()
    // Private files that previews and the app API must never expose by URL.
    writeFileSync(path.join(workspace, '.env'), 'TOP_SECRET_ENV_VALUE=1\n')
    writeFileSync(path.join(workspace, '.hidden.html'), '<h1>hidden</h1>')
    app = await startServer(
      {
        PORT: String(port),
        PREVIEW_PORT: String(previewPort),
        HOST: '127.0.0.1',
        PSWEB_ACCESS_KEY: ACCESS_KEY,
        PSWEB_WORKSPACE: workspace,
      },
      port,
    )
    appOrigin = `http://127.0.0.1:${port}`
    previewOrigin = `http://127.0.0.1:${previewPort}`
    const page = await fetch(appOrigin + '/')
    html = await page.text()
    const match = /<meta name="psweb-token" content="([^"]+)"/.exec(html)
    token = match?.[1] ?? ''
  })

  afterAll(async () => {
    for (const cleanup of cleanups.reverse()) {
      try {
        await cleanup()
      } catch {
        // Keep cleaning the rest.
      }
    }
  })

  test('serves a protected page with a request token and a separate preview origin', async () => {
    const response = await fetch(appOrigin + '/')
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('x-frame-options')).toBe('DENY')
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(html).toContain('id="access-gate"')
    expect(token.length).toBeGreaterThan(20)
    expect(html).not.toContain(ACCESS_KEY)
    expect(html).toContain(`<meta name="psweb-preview-origin" content="${previewOrigin}">`)
    expect(html).toContain('<meta name="psweb-preview-mode" content="origin">')
    expect(html).toContain('allow-same-origin')
    expect(previewOrigin).not.toBe(appOrigin)
    // Tokens, keys and preview code never go to the server log.
    expect(app.output()).not.toContain(token)
    expect(app.output()).not.toContain(ACCESS_KEY)
  })

  test('guards API routes with origin checks, the page token and the access key', async () => {
    const health = await fetch(apiUrl('/api/health'))
    expect(health.status).toBe(200)
    expect(await health.json()).toEqual({ ok: true, version: '2.0.0' })

    const noToken = await fetch(apiUrl('/api/info'))
    expect(noToken.status).toBe(401)
    expect((await noToken.json()).code).toBe('bad_token')

    const noKey = await fetch(apiUrl('/api/info'), { headers: { 'X-PSWeb-Token': token } })
    expect(noKey.status).toBe(401)
    expect((await noKey.json()).code).toBe('access_key_required')

    const wrongKey = await fetch(apiUrl('/api/info'), {
      headers: { 'X-PSWeb-Token': token, 'X-PSWeb-Key': ACCESS_KEY + '-wrong' },
    })
    expect(wrongKey.status).toBe(401)
    const wrongBody = await wrongKey.json()
    expect(wrongBody.code).toBe('access_key_required')
    expect(wrongBody.error).toContain('not correct')

    const ok = await fetch(apiUrl('/api/info'), { headers: keyHeaders() })
    expect(ok.status).toBe(200)
    const info = await ok.json()
    expect(info.preview).toEqual({ origin: previewOrigin, mode: 'origin', isolated: true })
    expect(info.security).toEqual({ accessKeyRequired: true })

    const sameOrigin = await fetch(apiUrl('/api/info'), {
      headers: { ...keyHeaders(), Origin: appOrigin, 'Sec-Fetch-Site': 'same-origin' },
    })
    expect(sameOrigin.status).toBe(200)

    // A reverse proxy may rewrite Host. Same-origin browser requests still pass.
    const proxied = await fetch(apiUrl('/api/info'), {
      headers: { ...keyHeaders(), Origin: 'https://public.example', 'Sec-Fetch-Site': 'same-origin' },
    })
    expect(proxied.status).toBe(200)

    const evil = await fetch(apiUrl('/api/info'), {
      headers: { ...keyHeaders(), Origin: 'https://evil.example' },
    })
    expect(evil.status).toBe(403)
    expect((await evil.json()).code).toBe('bad_origin')

    const previewCall = await fetch(apiUrl('/api/info'), {
      headers: { ...keyHeaders(), Origin: previewOrigin, 'Sec-Fetch-Site': 'same-site' },
    })
    expect(previewCall.status).toBe(403)
    expect((await previewCall.json()).code).toBe('bad_origin')

    // An opaque sandboxed preview sends Origin: null.
    const opaqueCall = await fetch(apiUrl('/api/exec'), {
      method: 'POST',
      headers: { ...keyHeaders(), 'Content-Type': 'application/json', Origin: 'null' },
      body: JSON.stringify({ command: 'Write-Output should-not-run' }),
    })
    expect(opaqueCall.status).toBe(403)
    expect((await opaqueCall.json()).code).toBe('bad_origin')

    const crossSite = await fetch(apiUrl('/api/info'), {
      headers: { ...keyHeaders(), 'Sec-Fetch-Site': 'cross-site' },
    })
    expect(crossSite.status).toBe(403)

    const preflight = await fetch(apiUrl('/api/exec'), {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' },
    })
    expect(preflight.status).toBe(403)
    expect(preflight.headers.get('access-control-allow-origin')).toBeNull()
  })

  test('blocks shell calls without full credentials and keeps them working for the app', async () => {
    const body = JSON.stringify({ command: "Write-Output 'guard-ok'", sessionId: 'security-test' })
    const noToken = await fetch(apiUrl('/api/exec'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    })
    expect(noToken.status).toBe(401)

    const noKey = await fetch(apiUrl('/api/exec'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-PSWeb-Token': token },
      body,
    })
    expect(noKey.status).toBe(401)

    const allowed = await fetch(apiUrl('/api/exec'), {
      method: 'POST',
      headers: { ...keyHeaders(), 'Content-Type': 'application/json', Origin: appOrigin, 'Sec-Fetch-Site': 'same-origin' },
      body,
    })
    expect(allowed.status).toBe(200)
    const result = await allowed.json()
    expect(result.ok).toBe(true)
    expect(result.output.some((line: { text: string }) => line.text.includes('guard-ok'))).toBe(true)
  })

  test('serves previews only from the isolated origin and only safe web files', async () => {
    const appWs = await fetch(appOrigin + '/ws/hello-world/index.html')
    expect(appWs.status).toBe(404)
    expect(await appWs.text()).toContain('isolated preview origin')

    const page = await fetch(previewOrigin + '/hello-world/index.html')
    expect(page.status).toBe(200)
    expect(page.headers.get('content-type')).toContain('text/html')
    expect(page.headers.get('x-content-type-options')).toBe('nosniff')
    expect(page.headers.get('referrer-policy')).toBe('no-referrer')
    const previewHtml = await page.text()
    expect(previewHtml).toContain('Hello, world!')
    expect(previewHtml).not.toContain(token)
    expect(previewHtml).not.toContain('psweb-token')

    const css = await fetch(previewOrigin + '/hello-world/styles.css')
    expect(css.status).toBe(200)
    expect(css.headers.get('content-type')).toContain('text/css')
    const js = await fetch(previewOrigin + '/hello-world/app.js')
    expect(js.status).toBe(200)
    expect(js.headers.get('content-type')).toContain('text/javascript')

    const folder = await fetch(previewOrigin + '/hello-world/')
    expect(folder.status).toBe(200)
    expect(await folder.text()).toContain('Hello, world!')

    // No API and no CORS on the preview origin.
    for (const route of ['/api/info', '/api/health', '/api/exec', '/api/fs/tree']) {
      const response = await fetch(previewOrigin + route)
      expect(response.status).toBe(404)
      expect(response.headers.get('access-control-allow-origin')).toBeNull()
    }
    const post = await fetch(previewOrigin + '/hello-world/index.html', { method: 'POST' })
    expect(post.status).toBe(405)

    // Private files, non-web files and path escapes stay blocked.
    for (const route of ['/.env', '/.hidden.html', '/hello.py', '/README.md', '/%2e%2e/package.json', '/hello-world/../../package.json']) {
      const response = await fetch(previewOrigin + route)
      expect(response.status).toBe(404)
      const text = await response.text()
      expect(text).not.toContain('TOP_SECRET_ENV_VALUE')
      expect(text).not.toContain('"name": "psweb"')
    }
  })
})

describe('PSWeb single-port sandbox preview mode', () => {
  let app: TestServer
  let origin = ''
  let token = ''
  let pageHtml = ''
  const headers = () => ({ 'X-PSWeb-Token': token, 'X-PSWeb-Key': ACCESS_KEY })

  beforeAll(async () => {
    const port = await freePort()
    const workspace = tempWorkspace()
    writeFileSync(path.join(workspace, '.env'), 'TOP_SECRET_ENV_VALUE=1\n')
    writeFileSync(path.join(workspace, '.hidden.html'), '<h1>hidden</h1>')
    app = await startServer(
      {
        PORT: String(port),
        HOST: '127.0.0.1',
        PSWEB_ACCESS_KEY: ACCESS_KEY,
        PREVIEW_MODE: 'sandbox',
        PSWEB_WORKSPACE: workspace,
      },
      port,
    )
    origin = `http://127.0.0.1:${port}`
    pageHtml = await (await fetch(origin + '/')).text()
    token = /<meta name="psweb-token" content="([^"]+)"/.exec(pageHtml)?.[1] ?? ''
  })

  afterAll(async () => {
    await app.stop()
  })

  test('uses an opaque-origin iframe without allow-same-origin and injects the storage shim', async () => {
    expect(token.length).toBeGreaterThan(20)
    expect(pageHtml).toContain('<meta name="psweb-preview-mode" content="sandbox">')
    expect(pageHtml).toContain('<meta name="psweb-preview-origin" content="">')
    const sandbox = /<iframe id="preview-frame"[^>]* sandbox="([^"]*)"/.exec(pageHtml)?.[1] ?? ''
    expect(sandbox).toContain('allow-scripts')
    expect(sandbox).not.toContain('allow-same-origin')
    expect(pageHtml).not.toContain(ACCESS_KEY)

    const info = await (await fetch(origin + '/api/info', { headers: headers() })).json()
    expect(info.preview).toEqual({ origin: '', mode: 'sandbox', isolated: true })
  })

  test('serves isolated preview files under /ws with CORS for sandbox modules and the storage shim', async () => {
    const page = await fetch(origin + '/ws/hello-world/index.html')
    expect(page.status).toBe(200)
    expect(page.headers.get('content-type')).toContain('text/html')
    expect(page.headers.get('access-control-allow-origin')).toBe('*')
    expect(page.headers.get('x-content-type-options')).toBe('nosniff')
    const html = await page.text()
    expect(html).toContain('Hello, world!')
    expect(html).not.toContain('psweb-preview-storage')
    expect(html).not.toContain(token)
    expect(html).not.toContain(ACCESS_KEY)

    const js = await fetch(origin + '/ws/hello-world/app.js')
    expect(js.status).toBe(200)
    expect(js.headers.get('content-type')).toContain('text/javascript')
    expect(js.headers.get('access-control-allow-origin')).toBe('*')
    expect(await js.text()).not.toContain('psweb-preview-storage')

    const css = await fetch(origin + '/ws/hello-world/styles.css')
    expect(css.status).toBe(200)
    expect(css.headers.get('content-type')).toContain('text/css')

    const missing = await fetch(origin + '/ws/nope.html')
    expect(missing.status).toBe(404)

    for (const route of ['/ws/.env', '/ws/.hidden.html', '/ws/hello.py', '/ws/README.md', '/ws/%2e%2e/package.json', '/ws/hello-world/../../package.json']) {
      const response = await fetch(origin + route)
      expect(response.status).toBe(404)
      const text = await response.text()
      expect(text).not.toContain('TOP_SECRET_ENV_VALUE')
      expect(text).not.toContain('"name": "psweb"')
    }

    const post = await fetch(origin + '/ws/hello-world/index.html', { method: 'POST' })
    expect(post.status).toBe(405)
  })

  test('builds a guarded self-contained bundle with inlined CSS, JS and the storage shim', async () => {
    const blocked = await fetch(origin + '/api/preview/bundle?path=hello-world/index.html')
    expect(blocked.status).toBe(401)
    expect(blocked.headers.get('access-control-allow-origin')).toBeNull()

    const response = await fetch(origin + '/api/preview/bundle?path=hello-world/index.html', { headers: headers() })
    expect(response.status).toBe(200)
    const bundle = await response.json()
    expect(bundle.ok).toBe(true)
    expect(bundle.path).toBe('hello-world/index.html')
    expect(bundle.basePath).toBe('/ws/hello-world/')
    const html: string = bundle.html
    expect(html).toContain('Hello, world!')
    expect(html).toContain('<head>')
    expect(html).toContain('<base href="/ws/hello-world/">')
    expect(html).toContain('psweb-preview-storage')
    expect(html).toContain('__PSWEB_PREVIEW_SEED__')
    expect(html).toContain("decodeURIComponent('hello-world%2Findex.html')")
    expect(html).toContain('<style>')
    expect(html).toContain('.card {')
    expect(html).toContain('button.addEventListener')
    expect(html).not.toContain('href="styles.css"')
    expect(html).not.toContain('src="app.js"')
    expect(html).not.toContain(token)
    expect(html).not.toContain(ACCESS_KEY)

    for (const bad of ['.env', 'hello.py', 'README.md', '../package.json', 'nope.html']) {
      const res = await fetch(origin + '/api/preview/bundle?path=' + encodeURIComponent(bad), { headers: headers() })
      expect(res.status).toBe(404)
      expect(await res.text()).not.toContain('TOP_SECRET_ENV_VALUE')
    }
  })

  test('still guards the app API and rejects opaque preview calls', async () => {
    const noToken = await fetch(origin + '/api/info')
    expect(noToken.status).toBe(401)
    expect(noToken.headers.get('access-control-allow-origin')).toBeNull()

    const ok = await fetch(origin + '/api/info', { headers: headers() })
    expect(ok.status).toBe(200)

    const fromPreview = await fetch(origin + '/api/exec', {
      method: 'POST',
      headers: { ...headers(), 'Content-Type': 'application/json', Origin: 'null' },
      body: JSON.stringify({ command: 'Write-Output should-not-run' }),
    })
    expect(fromPreview.status).toBe(403)
    expect((await fromPreview.json()).code).toBe('bad_origin')
  })
})

describe('PSWeb startup protection rules', () => {
  test('refuses misconfigured preview modes', async () => {
    const port = await freePort()
    const base = { PORT: String(port), HOST: '127.0.0.1', PSWEB_WORKSPACE: tempWorkspace() }
    const both = await runExpectFailure({ ...base, PREVIEW_MODE: 'sandbox', PREVIEW_PORT: String(port + 1) })
    expect(both.code).not.toBe(0)
    expect(both.output).toContain('only apply when PREVIEW_MODE=origin')

    const bogus = await runExpectFailure({ ...base, PREVIEW_MODE: 'magic' })
    expect(bogus.code).not.toBe(0)
    expect(bogus.output).toContain('PREVIEW_MODE must be')
  })

  test('refuses a public listener without a long access key', async () => {
    const port = await freePort()
    const previewPort = await freePort()
    const workspace = tempWorkspace()
    const base = {
      PORT: String(port),
      PREVIEW_PORT: String(previewPort),
      HOST: '0.0.0.0',
      PSWEB_WORKSPACE: workspace,
    }
    const missing = await runExpectFailure(base)
    expect(missing.code).not.toBe(0)
    expect(missing.output).toContain('PSWEB_ACCESS_KEY')

    const short = await runExpectFailure({ ...base, PSWEB_ACCESS_KEY: 'short-key' })
    expect(short.code).not.toBe(0)
    expect(short.output).toContain('at least 12 characters')
  })

  test('allows local loopback use without an access key but still needs the page token', async () => {
    const port = await freePort()
    const previewPort = await freePort()
    const workspace = tempWorkspace()
    const local = await startServer(
      { PORT: String(port), PREVIEW_PORT: String(previewPort), HOST: '127.0.0.1', PSWEB_WORKSPACE: workspace },
      port,
    )
    try {
      const origin = `http://127.0.0.1:${port}`
      const html = await (await fetch(origin + '/')).text()
      expect(html).not.toContain(ACCESS_KEY)
      const localToken = /<meta name="psweb-token" content="([^"]+)"/.exec(html)?.[1] ?? ''
      expect(localToken.length).toBeGreaterThan(20)

      const blocked = await fetch(origin + '/api/info')
      expect(blocked.status).toBe(401)
      expect((await blocked.json()).code).toBe('bad_token')

      const ok = await fetch(origin + '/api/info', { headers: { 'X-PSWeb-Token': localToken } })
      expect(ok.status).toBe(200)
      expect((await ok.json()).security).toEqual({ accessKeyRequired: false })
    } finally {
      await local.stop()
    }
  })
})
