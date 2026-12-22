// Preview file serving. Previews run in one of two isolated modes:
// - "origin": a separate server on its own port (PREVIEW_PORT / PREVIEW_ORIGIN).
// - "sandbox": a single-port opaque-origin iframe (sandbox has no allow-same-origin).
//   The guarded app API builds one self-contained HTML bundle with CSS, JS and
//   images inlined, plus a small script that gives the opaque frame a private
//   localStorage and sends changes to the parent app to survive a reload.
// In both modes, previewed code cannot read app storage or call the guarded API.
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { WorkspaceError, resolveInWorkspace } from './workspace'

export const PREVIEW_MIME_TYPES: Record<string, string> = {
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
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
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
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
}

export const PREVIEW_SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
}

const INLINE_ASSET_LIMIT = 2_000_000
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.avif', '.ico'])

// Runs inside the sandboxed (opaque-origin) preview document before app scripts.
// It replaces the blocked localStorage with a private store seeded by the parent
// app. Writes stay in window.name and are posted to the parent, which saves them
// per preview file so they survive closing and reopening the preview.
// __PSWEB_PREVIEW_PATH__ is filled by the server. __PSWEB_PREVIEW_SEED__ is filled
// by the app with encodeURIComponent(JSON text).
const STORAGE_SHIM = `(function () {
  try { window.localStorage.getItem('__psweb_probe__'); return; } catch (error) {}
  var previewPath = '';
  try { previewPath = decodeURIComponent('__PSWEB_PREVIEW_PATH__'); } catch (error) {}
  function makeStorage(propName, persistent) {
    var data = {};
    var namePrefix = '__psweb_preview__:';
    if (persistent) {
      var seeded = false;
      try {
        var seedText = '__PSWEB_PREVIEW_SEED__';
        if (seedText && seedText.indexOf('__PSWEB_PREVIEW_SEED') !== 0) {
          var fromSeed = JSON.parse(decodeURIComponent(seedText));
          if (fromSeed && typeof fromSeed === 'object' && !Array.isArray(fromSeed)) { data = fromSeed; seeded = true; }
        }
      } catch (error) {}
      if (!seeded) {
        try {
          var rawName = window.name || '';
          if (rawName.indexOf(namePrefix) === 0) {
            var fromName = JSON.parse(rawName.slice(namePrefix.length));
            if (fromName && typeof fromName === 'object' && !Array.isArray(fromName)) data = fromName;
          }
        } catch (error) {}
      }
    }
    function persist() {
      if (!persistent) return;
      var text = '';
      try { text = JSON.stringify(data); } catch (error) { return; }
      try { window.name = namePrefix + text; } catch (error) {}
      try {
        parent.postMessage({ type: 'psweb-preview-storage', path: previewPath, storage: text }, '*');
      } catch (error) {}
    }
    var api = {
      getItem: function (key) {
        key = String(key);
        return Object.prototype.hasOwnProperty.call(data, key) ? String(data[key]) : null;
      },
      setItem: function (key, value) { data[String(key)] = String(value); persist(); },
      removeItem: function (key) { delete data[String(key)]; persist(); },
      clear: function () { data = {}; persist(); },
      key: function (index) {
        var keys = Object.keys(data);
        var i = Number(index);
        return i >= 0 && i < keys.length ? keys[i] : null;
      },
    };
    Object.defineProperty(api, 'length', { get: function () { return Object.keys(data).length; } });
    var proxy = new Proxy(api, {
      get: function (target, prop) {
        if (typeof prop === 'string' && !(prop in target)) return api.getItem(prop);
        return target[prop];
      },
      set: function (target, prop, value) {
        if (typeof prop === 'string' && !(prop in target)) { api.setItem(prop, value); return true; }
        target[prop] = value;
        return true;
      },
      deleteProperty: function (target, prop) {
        if (typeof prop === 'string' && !(prop in target)) { api.removeItem(prop); return true; }
        delete target[prop];
        return true;
      },
      ownKeys: function () { return Object.keys(data); },
      getOwnPropertyDescriptor: function (target, prop) {
        if (Object.prototype.hasOwnProperty.call(data, prop)) {
          return { configurable: true, enumerable: true, writable: true, value: String(data[prop]) };
        }
        return Object.getOwnPropertyDescriptor(target, prop);
      },
    });
    try {
      Object.defineProperty(window, propName, { value: proxy, configurable: true });
    } catch (error) {
      try { window[propName] = proxy; } catch (other) {}
    }
  }
  makeStorage('localStorage', true);
  makeStorage('sessionStorage', false);
})();`

function previewText(message: string, status: number, extraHeaders: Record<string, string> = {}): Response {
  return new Response(message, {
    status,
    headers: {
      ...PREVIEW_SECURITY_HEADERS,
      ...extraHeaders,
      'Content-Type': 'text/plain; charset=utf-8',
    },
  })
}

/** Only plain web asset types are served. Hidden files and other types stay private. */
export function isPreviewRelativePathAllowed(rel: string): boolean {
  if (!rel) return false
  const segments = rel.replace(/\\/g, '/').split('/')
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') return false
    if (segment.startsWith('.')) return false
  }
  return Object.prototype.hasOwnProperty.call(PREVIEW_MIME_TYPES, path.extname(rel).toLowerCase())
}

export type PreviewServeOptions = {
  /** Add Access-Control-Allow-Origin: * so opaque-origin pages can load modules and fetch files. */
  cors?: boolean
}

/** Serve one workspace-relative preview path. `rel` must already be URL-decoded. */
export async function servePreviewRelative(
  workspaceDir: string,
  request: Request,
  relInput: string,
  options: PreviewServeOptions = {},
): Promise<Response> {
  const method = request.method.toUpperCase()
  const extra: Record<string, string> = options.cors ? { 'Access-Control-Allow-Origin': '*' } : {}
  if (method !== 'GET' && method !== 'HEAD') return previewText('Method not allowed', 405, extra)

  let rel = relInput.replace(/\\/g, '/').replace(/^\/+/, '')
  if (!rel || rel.endsWith('/')) rel += 'index.html'

  let abs: string
  let info: Awaited<ReturnType<typeof stat>>
  try {
    abs = resolveInWorkspace(workspaceDir, rel)
    info = await stat(abs)
    if (info.isDirectory()) {
      rel = rel.replace(/\/+$/, '') + '/index.html'
      abs = resolveInWorkspace(workspaceDir, rel)
      info = await stat(abs)
    }
  } catch {
    return previewText('Not found', 404, extra)
  }
  if (!info.isFile() || !isPreviewRelativePathAllowed(rel)) return previewText('Not found', 404, extra)

  const file = Bun.file(abs)
  if (!(await file.exists())) return previewText('Not found', 404, extra)
  const ext = path.extname(abs).toLowerCase()
  const headers = {
    ...PREVIEW_SECURITY_HEADERS,
    ...extra,
    'Content-Type': PREVIEW_MIME_TYPES[ext] ?? 'application/octet-stream',
  }
  if (method === 'HEAD') {
    return new Response(null, { headers: { ...headers, 'Content-Length': String(info.size) } })
  }
  return new Response(file, { headers })
}

/** Handler for the separate preview origin server (origin mode). */
export async function handlePreviewRequest(workspaceDir: string, request: Request): Promise<Response> {
  const url = new URL(request.url)
  let decoded: string
  try {
    decoded = decodeURIComponent(url.pathname)
  } catch {
    return previewText('Not found', 404)
  }
  if (decoded === '/api' || decoded.startsWith('/api/')) return previewText('Not found', 404)
  return servePreviewRelative(workspaceDir, request, decoded)
}

export type PreviewBundle = {
  path: string
  html: string
  basePath: string
}

function dirOfRel(rel: string): string {
  const dir = path.posix.dirname(rel)
  return dir === '.' ? '' : dir
}

function resolveLocalAsset(workspaceDir: string, refInput: string, fromDir: string): { abs: string; rel: string } | null {
  let ref = refInput.trim()
  if (!ref) return null
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref)) return null
  const cut = ref.search(/[?#]/)
  if (cut >= 0) ref = ref.slice(0, cut)
  if (!ref) return null
  try {
    ref = decodeURIComponent(ref)
  } catch {
    // Keep the raw text when it is not valid percent encoding.
  }
  ref = ref.replace(/\\/g, '/')
  const rel = ref.startsWith('/') ? ref.replace(/^\/+/, '') : path.posix.normalize(path.posix.join(fromDir || '', ref))
  if (!rel || rel.startsWith('..') || rel.split('/').some((segment) => !segment || segment.startsWith('.'))) return null
  if (!isPreviewRelativePathAllowed(rel)) return null
  try {
    return { abs: resolveInWorkspace(workspaceDir, rel), rel }
  } catch {
    return null
  }
}

async function readTextAsset(workspaceDir: string, ref: string, fromDir: string, extensions: string[]): Promise<{ rel: string; text: string } | null> {
  const hit = resolveLocalAsset(workspaceDir, ref, fromDir)
  if (!hit) return null
  if (!extensions.includes(path.extname(hit.rel).toLowerCase())) return null
  try {
    const info = await stat(hit.abs)
    if (!info.isFile() || info.size > INLINE_ASSET_LIMIT) return null
    return { rel: hit.rel, text: await Bun.file(hit.abs).text() }
  } catch {
    return null
  }
}

async function dataUrlForAsset(workspaceDir: string, ref: string, fromDir: string): Promise<string | null> {
  const hit = resolveLocalAsset(workspaceDir, ref, fromDir)
  if (!hit) return null
  const mime = PREVIEW_MIME_TYPES[path.extname(hit.rel).toLowerCase()]
  if (!mime) return null
  try {
    const info = await stat(hit.abs)
    if (!info.isFile() || info.size > INLINE_ASSET_LIMIT) return null
    const bytes = Buffer.from(await Bun.file(hit.abs).arrayBuffer())
    return `data:${mime.split(';')[0]};base64,${bytes.toString('base64')}`
  } catch {
    return null
  }
}

async function inlineCssAssets(workspaceDir: string, css: string, cssDir: string): Promise<string> {
  const pattern = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi
  const matches = [...css.matchAll(pattern)]
  let out = ''
  let last = 0
  for (const match of matches) {
    const start = match.index ?? 0
    out += css.slice(last, start)
    const dataUrl = await dataUrlForAsset(workspaceDir, match[2], cssDir)
    out += dataUrl ? `url("${dataUrl}")` : match[0]
    last = start + match[0].length
  }
  return out + css.slice(last)
}

async function replaceAsync(input: string, regex: RegExp, replacer: (match: RegExpExecArray) => Promise<string>): Promise<string> {
  const matches = [...input.matchAll(regex)]
  let out = ''
  let last = 0
  for (const raw of matches) {
    const match = raw as RegExpExecArray
    const start = match.index ?? 0
    out += input.slice(last, start)
    out += await replacer(match)
    last = start + match[0].length
  }
  return out + input.slice(last)
}

function attrValue(tag: string, name: string): string | null {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)
  if (!match) return null
  return match[1] ?? match[2] ?? match[3] ?? ''
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
}

/**
 * Build one self-contained HTML document for a sandboxed preview. Local CSS, JS
 * and images are inlined so the opaque frame does not need cookie-auth requests
 * for normal assets. External URLs stay untouched.
 */
export async function buildPreviewBundle(workspaceDir: string, relInput: string): Promise<PreviewBundle> {
  let rel = String(relInput ?? '').replace(/\\/g, '/').replace(/^\/+/, '')
  if (!rel || rel.endsWith('/')) rel += 'index.html'
  let abs: string
  let info: Awaited<ReturnType<typeof stat>>
  try {
    abs = resolveInWorkspace(workspaceDir, rel)
    info = await stat(abs)
    if (info.isDirectory()) {
      rel = rel.replace(/\/+$/, '') + '/index.html'
      abs = resolveInWorkspace(workspaceDir, rel)
      info = await stat(abs)
    }
  } catch {
    throw new WorkspaceError('Cannot find that preview file in the workspace.', 404)
  }
  const ext = path.extname(rel).toLowerCase()
  if (!info.isFile() || !isPreviewRelativePathAllowed(rel) || (ext !== '.html' && ext !== '.htm')) {
    throw new WorkspaceError('Preview needs an HTML file inside the workspace.', 404)
  }
  if (info.size > INLINE_ASSET_LIMIT) throw new WorkspaceError('This HTML file is too large to preview.', 413)

  let html = await Bun.file(abs).text()
  const dir = dirOfRel(rel)
  const basePath = '/ws/' + (dir ? dir.split('/').map(encodeURIComponent).join('/') + '/' : '')

  // Inline local stylesheets.
  html = await replaceAsync(html, /<link\b[^>]*>/gi, async (match) => {
    const tag = match[0]
    const relAttr = (attrValue(tag, 'rel') ?? '').toLowerCase().split(/\s+/)
    const href = attrValue(tag, 'href')
    if (!relAttr.includes('stylesheet') || !href) return tag
    const asset = await readTextAsset(workspaceDir, href, dir, ['.css'])
    if (!asset) return tag
    const css = await inlineCssAssets(workspaceDir, asset.text, dirOfRel(asset.rel))
    const media = attrValue(tag, 'media')
    const mediaAttr = media ? ` media="${escapeAttr(media)}"` : ''
    return `<style${mediaAttr}>\n${css.replace(/<\/style/gi, '<\\/style')}\n</style>`
  })

  // Inline local images used in src attributes.
  html = await replaceAsync(html, /(\bsrc\s*=\s*)(["'])([^"']+)\2/gi, async (match) => {
    const hit = resolveLocalAsset(workspaceDir, match[3], dir)
    if (!hit || !IMAGE_EXTENSIONS.has(path.extname(hit.rel).toLowerCase())) return match[0]
    const dataUrl = await dataUrlForAsset(workspaceDir, match[3], dir)
    return dataUrl ? `${match[1]}${match[2]}${dataUrl}${match[2]}` : match[0]
  })

  // Inline local classic scripts (and simple module scripts without imports).
  html = await replaceAsync(html, /<script\b([^>]*)>([\s\S]*?)<\/script>/gi, async (match) => {
    const tag = match[0]
    const attrs = match[1]
    const src = attrValue(attrs, 'src')
    if (!src) return tag
    const asset = await readTextAsset(workspaceDir, src, dir, ['.js', '.mjs'])
    if (!asset) return tag
    const isModule = (attrValue(attrs, 'type') ?? '').toLowerCase() === 'module'
    if (isModule && /\b(?:import|export)\b/.test(asset.text)) return tag
    const hadDefer = /\bdefer\b/i.test(attrs)
    const hadAsync = /\basync\b/i.test(attrs)
    let code = asset.text.replace(/<\/script/gi, '<\\/script')
    if (!isModule && (hadDefer || hadAsync)) {
      code = `document.addEventListener('DOMContentLoaded', function () {\n${code}\n});`
    }
    return `<script${isModule ? ' type="module"' : ''}>\n${code}\n</script>`
  })

  const safePath = encodeURIComponent(rel).replace(/'/g, '%27')
  const shim = STORAGE_SHIM.replaceAll('__PSWEB_PREVIEW_PATH__', safePath)
  const headInject = `<base href="${escapeAttr(basePath)}">\n<script>${shim}</script>`
  if (/<head\b[^>]*>/i.test(html)) html = html.replace(/<head\b[^>]*>/i, (found) => `${found}\n${headInject}`)
  else html = `${headInject}\n${html}`

  return { path: rel, html, basePath }
}
