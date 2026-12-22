// Request protection helpers: page request token, optional access key and
// same-origin checks. These keep other web pages and isolated previews from
// calling PSWeb's shell, file and AI APIs.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

export const ACCESS_KEY_MIN_LENGTH = 12

export function makeToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url')
}

/** Compare two strings without leaking how many characters match. */
export function safeEqual(left: string, right: string): boolean {
  const a = createHash('sha256').update(String(left)).digest()
  const b = createHash('sha256').update(String(right)).digest()
  return timingSafeEqual(a, b)
}

export function isLoopbackHost(host: string): boolean {
  const cleaned = host.trim().toLowerCase().replace(/^\[/, '').replace(/\]$/, '')
  return cleaned === 'localhost' || cleaned === '127.0.0.1' || cleaned === '::1' || cleaned === '0:0:0:0:0:0:0:1'
}

function normalizeOrigin(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.origin.toLowerCase()
  } catch {
    return null
  }
}

/** Origins that belong to this PSWeb app, including a reverse proxy in front. */
export function allowedOriginsFor(request: Request, url: URL): Set<string> {
  const allowed = new Set<string>()
  const add = (value: string | null | undefined) => {
    const origin = normalizeOrigin(value)
    if (origin) allowed.add(origin)
  }
  add(url.origin)
  const proto = (request.headers.get('x-forwarded-proto') ?? url.protocol.replace(':', '')).split(',')[0].trim().toLowerCase()
  const host = (request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? '').split(',')[0].trim()
  if (host && (proto === 'http' || proto === 'https')) add(`${proto}://${host}`)
  return allowed
}

export type ApiAccessDenied = {
  status: number
  code: 'bad_origin' | 'bad_token' | 'access_key_required'
  error: string
}

/**
 * Check one API request. Returns null when the request may continue.
 * - Requests from other sites or origins are refused.
 * - Every API request needs the random page token from the PSWeb page.
 * - When an access key is configured, every API request also needs it.
 */
export function checkApiAccess(
  request: Request,
  url: URL,
  options: { pageToken: string; accessKey?: string },
): ApiAccessDenied | null {
  const fetchSite = (request.headers.get('sec-fetch-site') ?? '').trim().toLowerCase()
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return { status: 403, code: 'bad_origin', error: 'Requests from other sites are not accepted.' }
  }
  const origin = request.headers.get('origin')
  if (origin !== null) {
    const normalized = normalizeOrigin(origin)
    // Reverse proxies can rewrite Host to an internal address. When that happens,
    // the Origin header no longer matches url.origin. Browsers set Sec-Fetch-Site
    // themselves (page scripts cannot change it), so a same-origin value is a
    // trustworthy fallback. Opaque previews and other ports are same-site or
    // cross-site and were already refused above; Origin: null is never allowed.
    const sameOriginBrowserRequest = (request.headers.get('sec-fetch-site') ?? '').trim().toLowerCase() === 'same-origin'
    if (!normalized || (!allowedOriginsFor(request, url).has(normalized) && !sameOriginBrowserRequest)) {
      return { status: 403, code: 'bad_origin', error: 'Requests from other origins are not accepted.' }
    }
  }
  const token = request.headers.get('x-psweb-token') ?? ''
  if (!options.pageToken || !token || !safeEqual(token, options.pageToken)) {
    return {
      status: 401,
      code: 'bad_token',
      error: 'The PSWeb request token is missing or out of date. Reload the page and try again.',
    }
  }
  const accessKey = (options.accessKey ?? '').trim()
  if (accessKey) {
    const supplied = request.headers.get('x-psweb-key') ?? ''
    if (!supplied || !safeEqual(supplied, accessKey)) {
      return {
        status: 401,
        code: 'access_key_required',
        error: supplied ? 'The PSWeb access key is not correct. Try again.' : 'Enter the PSWeb access key to continue.',
      }
    }
  }
  return null
}
