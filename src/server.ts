// PSWeb server: protected app APIs, real workspace files, real PowerShell
// sessions, code runners, syntax checks, the AI proxy and an isolated preview
// origin that serves static workspace web files on its own port.
import { existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { AiError, aiStatus, callAi, envAiProviders, type AiRequest } from './ai'
import { checkCode } from './checks'
import { buildPreviewBundle, handlePreviewRequest, servePreviewRelative } from './preview'
import { PwshPool } from './pwsh'
import { ACCESS_KEY_MIN_LENGTH, checkApiAccess, isLoopbackHost, makeToken } from './security'
import {
  WorkspaceError,
  buildTree,
  detectPowerShell,
  detectRuntimes,
  ensureWorkspace,
  makeDirectory,
  readTextFile,
  removeEntry,
  renameEntry,
  runCodeFile,
  writeTextFile,
} from './workspace'

function failStart(message: string): never {
  console.error(`PSWeb could not start: ${message}`)
  process.exit(1)
}

function findProjectRoot(): string {
  const candidates = [
    path.resolve(import.meta.dir, '..'),
    path.resolve(import.meta.dir),
    process.cwd(),
  ]
  for (const candidate of candidates) {
    if (existsSync(path.join(candidate, 'package.json'))) return candidate
  }
  return process.cwd()
}

function findPublicDir(projectRoot: string): string {
  const candidates = [
    path.join(projectRoot, 'public'),
    path.resolve(import.meta.dir, 'public'),
    path.resolve(import.meta.dir, '..', 'public'),
    path.resolve(process.cwd(), 'public'),
  ]
  for (const candidate of candidates) {
    if (existsSync(path.join(candidate, 'index.html'))) return candidate
  }
  throw new Error('Cannot find the public folder with index.html.')
}

function readPort(raw: string | undefined, fallback: number, label: string): number {
  if (!raw || !raw.trim()) return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    failStart(`${label} must be a whole number between 1 and 65535.`)
  }
  return value
}

function readPreviewOrigin(raw: string | undefined): string | null {
  if (!raw || !raw.trim()) return null
  let parsed: URL
  try {
    parsed = new URL(raw.trim())
  } catch {
    failStart('PREVIEW_ORIGIN must be a full URL such as https://preview.example.com.')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    failStart('PREVIEW_ORIGIN must start with http:// or https://.')
  }
  if (parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.username || parsed.password) {
    failStart('PREVIEW_ORIGIN must be only the origin, such as https://preview.example.com (no path or query).')
  }
  return parsed.origin
}

const projectRoot = findProjectRoot()
const publicDir = findPublicDir(projectRoot)
const workspaceDir = process.env.PSWEB_WORKSPACE
  ? path.resolve(process.env.PSWEB_WORKSPACE)
  : path.join(projectRoot, 'workspace')
const port = readPort(process.env.PORT, 3000, 'PORT')
const rawPreviewMode = (process.env.PREVIEW_MODE ?? '').trim().toLowerCase() || 'origin'
if (rawPreviewMode !== 'origin' && rawPreviewMode !== 'sandbox') {
  failStart('PREVIEW_MODE must be "origin" (separate preview port) or "sandbox" (single port, opaque origin).')
}
const previewMode: 'origin' | 'sandbox' = rawPreviewMode
if (previewMode === 'sandbox' && (process.env.PREVIEW_ORIGIN?.trim() || process.env.PREVIEW_PORT?.trim())) {
  failStart('PREVIEW_ORIGIN and PREVIEW_PORT only apply when PREVIEW_MODE=origin.')
}
const previewPort = previewMode === 'origin' ? readPort(process.env.PREVIEW_PORT, port + 1, 'PREVIEW_PORT') : 0
if (previewMode === 'origin' && previewPort === port) {
  failStart('PREVIEW_PORT must be different from PORT. The preview needs its own origin.')
}
const host = (process.env.HOST ?? '').trim() || '127.0.0.1'
const previewHost = (process.env.PREVIEW_HOST ?? '').trim() || host
const publicPreviewOrigin = previewMode === 'origin' ? readPreviewOrigin(process.env.PREVIEW_ORIGIN) : null
const accessKey = (process.env.PSWEB_ACCESS_KEY ?? '').trim()

if (!isLoopbackHost(host) && !accessKey) {
  failStart(
    `The app is set to listen on ${host}, but PSWEB_ACCESS_KEY is not set. ` +
      'Real PowerShell is powerful, so a public server needs an access key of at least ' +
      `${ACCESS_KEY_MIN_LENGTH} characters. Set PSWEB_ACCESS_KEY, or use HOST=127.0.0.1 for local use.`,
  )
}
if (!isLoopbackHost(host) && accessKey.length < ACCESS_KEY_MIN_LENGTH) {
  failStart(`PSWEB_ACCESS_KEY must have at least ${ACCESS_KEY_MIN_LENGTH} characters for a public server.`)
}

const pageToken = makeToken(32)
const shellInfo = detectPowerShell(projectRoot)
const pwshPool = shellInfo.available && shellInfo.path ? new PwshPool(shellInfo.path) : null
const MAX_JSON_CHARS = 2_600_000
const IDLE_TIMEOUT_SECONDS = 120

await ensureWorkspace(workspaceDir)

const indexTemplate = await Bun.file(path.join(publicDir, 'index.html')).text()

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.map': 'application/json; charset=utf-8',
  '.pdf': 'application/pdf',
}

const APP_SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function forwardedProto(request: Request, url: URL): string {
  const raw = (request.headers.get('x-forwarded-proto') ?? url.protocol.replace(':', '')).split(',')[0].trim().toLowerCase()
  return raw === 'https' ? 'https' : 'http'
}

/** Public origin of the isolated preview server, as seen by this browser. */
function previewOriginFor(request: Request, url: URL): string {
  if (previewMode === 'sandbox') return ''
  if (publicPreviewOrigin) return publicPreviewOrigin
  const hostname = url.hostname || 'localhost'
  return `${forwardedProto(request, url)}://${hostname}:${previewPort}`
}

function renderIndexHtml(request: Request, url: URL): string {
  const sandboxFlags = previewMode === 'sandbox'
    ? 'allow-scripts allow-forms allow-modals allow-popups allow-downloads'
    : 'allow-scripts allow-forms allow-modals allow-popups allow-same-origin allow-downloads'
  return indexTemplate
    .replaceAll('__PSWEB_TOKEN__', escapeAttr(pageToken))
    .replaceAll('__PSWEB_PREVIEW_ORIGIN__', escapeAttr(previewOriginFor(request, url)))
    .replaceAll('__PSWEB_PREVIEW_MODE__', previewMode)
    .replaceAll('__PSWEB_IFRAME_SANDBOX__', sandboxFlags)
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...APP_SECURITY_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })
}

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  const declared = Number(request.headers.get('content-length') ?? 0)
  if (declared > MAX_JSON_CHARS) throw new WorkspaceError('The request is too large.', 413)
  const text = await request.text()
  if (text.length > MAX_JSON_CHARS) throw new WorkspaceError('The request is too large.', 413)
  let data: unknown
  try {
    data = JSON.parse(text || '{}')
  } catch {
    throw new WorkspaceError('The request body is not valid JSON.', 400)
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new WorkspaceError('The request body must be a JSON object.', 400)
  }
  return data as Record<string, unknown>
}

function safeSessionId(value: unknown): string {
  if (typeof value !== 'string') return 'default'
  const cleaned = value.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80)
  return cleaned || 'default'
}

async function isDirectory(target: string): Promise<boolean> {
  try {
    return (await stat(target)).isDirectory()
  } catch {
    return false
  }
}

async function handleApi(request: Request, url: URL, pathname: string): Promise<Response> {
  const method = request.method.toUpperCase()
  if (method === 'OPTIONS') {
    return json({ error: 'Cross-origin requests are not allowed.' }, 403)
  }
  if (pathname === '/api/health' && method === 'GET') {
    return json({ ok: true, version: '2.0.0' })
  }

  const denied = checkApiAccess(request, url, { pageToken, accessKey })
  if (denied) {
    if (process.env.PSWEB_DEBUG === '1') {
      console.warn(
        '[psweb debug] API request refused:',
        denied.code,
        JSON.stringify({
          origin: request.headers.get('origin'),
          host: request.headers.get('host'),
          forwardedHost: request.headers.get('x-forwarded-host'),
          forwardedProto: request.headers.get('x-forwarded-proto'),
          fetchSite: request.headers.get('sec-fetch-site'),
          urlOrigin: url.origin,
        }),
      )
    }
    return json({ error: denied.error, code: denied.code }, denied.status)
  }

  if (pathname === '/api/info' && method === 'GET') {
    return json({
      version: '2.0.0',
      platform: process.platform,
      shell: shellInfo,
      workspace: {
        root: workspaceDir,
        name: path.basename(workspaceDir),
      },
      preview: {
        origin: previewOriginFor(request, url),
        mode: previewMode,
        isolated: true,
      },
      security: {
        accessKeyRequired: Boolean(accessKey),
      },
      runtimes: detectRuntimes(projectRoot, shellInfo),
      ai: aiStatus(),
    })
  }

  if (pathname === '/api/fs/tree' && method === 'GET') {
    return json({ tree: await buildTree(workspaceDir) })
  }

  if (pathname === '/api/fs/file' && method === 'GET') {
    const rel = url.searchParams.get('path') ?? ''
    return json(await readTextFile(workspaceDir, rel))
  }

  if (pathname === '/api/fs/file' && method === 'PUT') {
    const body = await readJsonBody(request)
    const rel = typeof body.path === 'string' ? body.path : ''
    const content = typeof body.content === 'string' ? body.content : ''
    return json({ ok: true, ...(await writeTextFile(workspaceDir, rel, content)) })
  }

  if (pathname === '/api/fs/mkdir' && method === 'POST') {
    const body = await readJsonBody(request)
    const rel = typeof body.path === 'string' ? body.path : ''
    return json({ ok: true, ...(await makeDirectory(workspaceDir, rel)) })
  }

  if (pathname === '/api/fs/rename' && method === 'POST') {
    const body = await readJsonBody(request)
    const rel = typeof body.path === 'string' ? body.path : ''
    const newName = typeof body.newName === 'string' ? body.newName : ''
    return json({ ok: true, ...(await renameEntry(workspaceDir, rel, newName)) })
  }

  if (pathname === '/api/fs/delete' && method === 'POST') {
    const body = await readJsonBody(request)
    const rel = typeof body.path === 'string' ? body.path : ''
    await removeEntry(workspaceDir, rel)
    return json({ ok: true })
  }

  if (pathname === '/api/exec' && method === 'POST') {
    const body = await readJsonBody(request)
    if (!shellInfo.available || !pwshPool) {
      throw new WorkspaceError(
        'PowerShell is not installed on this machine. Install PowerShell 7, then restart PSWeb. See the README for the setup command.',
        503,
      )
    }
    const command = typeof body.command === 'string' ? body.command : ''
    if (!command.trim()) throw new WorkspaceError('Type a command to run.', 400)
    if (command.length > 40_000) throw new WorkspaceError('This command is too long for the terminal.', 413)
    const sessionId = safeSessionId(body.sessionId)
    let startCwd = workspaceDir
    if (typeof body.cwd === 'string' && body.cwd.trim()) {
      const wanted = body.cwd.trim()
      if (path.isAbsolute(wanted) && (await isDirectory(wanted))) startCwd = wanted
    }
    const session = pwshPool.get(sessionId, startCwd)
    // If the browser has a different saved folder for a living session, move there first.
    if (typeof body.cwd === 'string' && body.cwd.trim() && body.cwd.trim() !== session.cwd) {
      const wanted = body.cwd.trim()
      if (path.isAbsolute(wanted) && (await isDirectory(wanted))) {
        const moved = await session.run(`Set-Location -LiteralPath '${wanted.replace(/'/g, "''")}'`, 10_000)
        if (moved.exitCode !== 0) {
          return json({ ok: true, ...(await session.run(command)) })
        }
      }
    }
    return json({ ok: true, ...(await session.run(command)) })
  }

  if (pathname === '/api/run' && method === 'POST') {
    const body = await readJsonBody(request)
    const rel = typeof body.path === 'string' ? body.path : ''
    return json(await runCodeFile(workspaceDir, rel, shellInfo))
  }

  if (pathname === '/api/preview/bundle' && method === 'GET') {
    const rel = url.searchParams.get('path') ?? ''
    const bundle = await buildPreviewBundle(workspaceDir, rel)
    return json({ ok: true, ...bundle })
  }

  if (pathname === '/api/check' && method === 'POST') {
    const body = await readJsonBody(request)
    const rel = typeof body.path === 'string' ? body.path : ''
    const code = typeof body.code === 'string' ? body.code : ''
    if (code.length > 1_500_000) throw new WorkspaceError('This file is too large to check.', 413)
    // Use the base name for the extension lookup only. No disk read is needed.
    return json(await checkCode(rel, code, shellInfo))
  }

  if (pathname === '/api/ai/chat' && method === 'POST') {
    const body = await readJsonBody(request)
    const result = await callAi(body as AiRequest)
    return json({ ok: true, ...result })
  }

  return json({ error: 'API route not found.' }, 404)
}

async function serveAppFile(request: Request, url: URL, pathname: string): Promise<Response> {
  if (pathname === '/ws' || pathname.startsWith('/ws/')) {
    if (previewMode === 'sandbox') {
      const rel = pathname.replace(/^\/ws\/?/, '')
      return await servePreviewRelative(workspaceDir, request, rel, { cors: true })
    }
    return new Response('Preview files are served from the isolated preview origin, not from the app.', {
      status: 404,
      headers: { ...APP_SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' },
    })
  }
  const requestPath = pathname === '/' ? '/index.html' : pathname
  const filePath = path.resolve(publicDir, '.' + requestPath)
  if (filePath !== publicDir && !filePath.startsWith(publicDir + path.sep)) {
    return new Response('Not found', { status: 404, headers: APP_SECURITY_HEADERS })
  }
  const file = Bun.file(filePath)
  if (!(await file.exists())) return new Response('Not found', { status: 404, headers: APP_SECURITY_HEADERS })
  if (filePath === path.join(publicDir, 'index.html')) {
    return new Response(renderIndexHtml(request, url), {
      headers: {
        ...APP_SECURITY_HEADERS,
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    })
  }
  const ext = path.extname(filePath).toLowerCase()
  return new Response(file, {
    headers: {
      ...APP_SECURITY_HEADERS,
      'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
      'Cache-Control': 'no-cache',
    },
  })
}

let previewServer: ReturnType<typeof Bun.serve> | null = null
if (previewMode === 'origin') {
  try {
    previewServer = Bun.serve({
      port: previewPort,
      hostname: previewHost,
      idleTimeout: 30,
      fetch: (request) => handlePreviewRequest(workspaceDir, request),
    })
  } catch (error) {
    failStart(
      `the preview server could not listen on ${previewHost}:${previewPort}. ` +
        `Choose a free PREVIEW_PORT, or use PREVIEW_MODE=sandbox. (${error instanceof Error ? error.message : String(error)})`,
    )
  }
}

const appServer = Bun.serve({
  port,
  hostname: host,
  idleTimeout: IDLE_TIMEOUT_SECONDS,
  async fetch(request) {
    const url = new URL(request.url)
    let pathname: string
    try {
      pathname = decodeURIComponent(url.pathname)
    } catch {
      return new Response('Bad request', { status: 400, headers: APP_SECURITY_HEADERS })
    }

    try {
      if (pathname.startsWith('/api/')) {
        return await handleApi(request, url, pathname)
      }
      return await serveAppFile(request, url, pathname)
    } catch (error) {
      if (error instanceof WorkspaceError || error instanceof AiError) {
        return json({ error: error.message }, error.status)
      }
      console.error('PSWeb server error:', error)
      return json({ error: 'Something went wrong on the PSWeb server. Check the server log.' }, 500)
    }
  },
})

const shownHost = host === '0.0.0.0' || host === '::' ? 'localhost' : host
const shownPreviewHost = previewHost === '0.0.0.0' || previewHost === '::' ? 'localhost' : previewHost
console.log(`PSWeb is running at http://${shownHost}:${appServer.port}`)
if (previewMode === 'sandbox') {
  console.log('Preview mode: sandbox (single port, opaque origin, isolated from the app)')
} else {
  console.log(`Preview origin (isolated): ${publicPreviewOrigin ?? `http://${shownPreviewHost}:${previewServer?.port}`}`)
}
console.log(`Access key: ${accessKey ? 'required' : isLoopbackHost(host) ? 'not set (local loopback only)' : 'required'}`)
if (isLoopbackHost(host)) {
  console.log('Local mode: only this machine can reach PSWeb. For a public server, set HOST=0.0.0.0 and PSWEB_ACCESS_KEY.')
}
if (shellInfo.available) {
  console.log(`Real shell: ${shellInfo.name} (${shellInfo.path})`)
} else {
  console.log('Real shell: PowerShell was not found. Install PowerShell 7 to run real commands. See README.md.')
}
console.log(`Workspace: ${workspaceDir}`)
const envProviders = envAiProviders()
if (envProviders.length) console.log(`AI server keys ready for: ${envProviders.join(', ')}`)

const shutdown = () => {
  pwshPool?.closeAll()
  previewServer?.stop(true)
  appServer.stop(true)
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
