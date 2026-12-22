// PSWeb 2.0 — a real PowerShell coding studio with an AI builder in the browser.
// Files live in a real workspace folder on the server. The terminal runs real
// PowerShell. The AI helper can create and change real files in that folder.

import { escapeHtml, highlightCode, languageLabel, languageOf } from './js/highlight.js'
import { autoFixCode, localDiagnostics } from './js/autocorrect.js'

const $ = (id) => document.getElementById(id)

function metaContent(name) {
  return document.querySelector(`meta[name="${name}"]`)?.content ?? ''
}

// Injected into index.html by the server. Both values stay on the app origin.
const PAGE_TOKEN = metaContent('psweb-token')
const PREVIEW_ORIGIN = metaContent('psweb-preview-origin').replace(/\/+$/, '')
const PREVIEW_MODE = metaContent('psweb-preview-mode') || 'origin'
const ACCESS_STORAGE_KEY = 'psweb.access.v2'

function storedAccessKey() {
  try {
    return sessionStorage.getItem(ACCESS_STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

// ---------------------------------------------------------------------------
// Small helpers and icons
// ---------------------------------------------------------------------------

const ICONS = {
  chevron: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  folderClosed: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M1.5 3.5h4.2l1.4 1.6h7.4v7.6h-13z" fill="#d9a441"/><path d="M1.5 6.2h13v6.5h-13z" fill="#f0c66a"/></svg>',
  folderOpen: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M1.5 3.5h4.2l1.4 1.6h7.4v2.1h-13z" fill="#b8892f"/><path d="M1.5 6.4h13.7l-1.3 6.3H1.5z" fill="#f0c66a"/></svg>',
  file: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M3.5 1.5h5.6l3.4 3.4v9.6h-9z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M9 1.8V5h3.2" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
  pencil: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M11.2 2.3 13.7 4.8 6 12.5l-3.3.8.8-3.3z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>',
  trash: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M3 4.5h10M6.4 4.5V3h3.2v1.5M4.6 4.5l.7 8.5h5.4l.7-8.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  close: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
}

function iconHtml(name) {
  return ICONS[name] ?? ''
}

function makeId() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  } catch {
    // Use the fallback below.
  }
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
}

function extOf(name) {
  const text = String(name).toLowerCase()
  const dot = text.lastIndexOf('.')
  if (dot <= 0) return 'other'
  const ext = text.slice(dot + 1)
  if (['html', 'htm', 'xml', 'svg'].includes(ext)) return 'html'
  if (['css', 'scss'].includes(ext)) return 'css'
  if (['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'mts', 'cts'].includes(ext)) return 'js'
  if (ext === 'json') return 'json'
  if (['md', 'markdown'].includes(ext)) return 'md'
  if (['py', 'pyw'].includes(ext)) return 'py'
  if (['ps1', 'psm1', 'psd1'].includes(ext)) return 'ps1'
  if (['sh', 'bash', 'zsh'].includes(ext)) return 'shell'
  if (['c', 'h', 'cc', 'cpp', 'cxx', 'hpp'].includes(ext)) return 'c'
  if (ext === 'txt') return 'txt'
  return 'other'
}

const RUNNABLE_EXT = new Set(['html', 'htm', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'mts', 'cts', 'py', 'pyw', 'ps1', 'sh', 'bash', 'c', 'cc', 'cpp', 'cxx', 'go', 'rs', 'java', 'rb', 'php', 'lua', 'r', 'pl'])
const SERVER_CHECK_EXT = new Set(['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'mts', 'cts', 'json', 'py', 'pyw', 'ps1', 'psm1', 'psd1'])
const LOCAL_CHECK_LANGS = new Set(['css', 'sh', 'c', 'cpp', 'go', 'rs', 'java', 'rb', 'php', 'lua', 'r'])

const FALLBACK_PROVIDERS = {
  openai: { label: 'OpenAI', needsKey: true, defaultModel: 'gpt-4o-mini', defaultBaseUrl: 'https://api.openai.com/v1', help: 'Uses the OpenAI API. Create a key at platform.openai.com.', envKeyNames: ['OPENAI_API_KEY'], envConfigured: false },
  openrouter: { label: 'OpenRouter', needsKey: true, defaultModel: 'openrouter/auto', defaultBaseUrl: 'https://openrouter.ai/api/v1', help: 'One key for many models from different companies.', envKeyNames: ['OPENROUTER_API_KEY'], envConfigured: false },
  anthropic: { label: 'Anthropic (Claude)', needsKey: true, defaultModel: 'claude-sonnet-4-5', defaultBaseUrl: 'https://api.anthropic.com/v1', help: 'Claude models are strong at coding and explanations.', envKeyNames: ['ANTHROPIC_API_KEY'], envConfigured: false },
  gemini: { label: 'Google Gemini', needsKey: true, defaultModel: 'gemini-3.5-flash-lite', defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta', help: 'Uses a Gemini API key from Google AI Studio.', envKeyNames: ['GOOGLE_API_KEY', 'GEMINI_API_KEY'], envConfigured: false },
  groq: { label: 'Groq', needsKey: true, defaultModel: 'llama-3.3-70b-versatile', defaultBaseUrl: 'https://api.groq.com/openai/v1', help: 'Fast open models with an OpenAI-compatible API.', envKeyNames: ['GROQ_API_KEY'], envConfigured: false },
  ollama: { label: 'Ollama (local models)', needsKey: false, defaultModel: 'llama3.2', defaultBaseUrl: 'http://127.0.0.1:11434/v1', help: 'Runs models on your own machine. Start Ollama first.', envKeyNames: [], envConfigured: false },
  custom: { label: 'Custom (OpenAI-compatible)', needsKey: false, defaultModel: '', defaultBaseUrl: '', help: 'Any server that speaks the OpenAI chat completions API.', envKeyNames: ['CUSTOM_AI_API_KEY'], envConfigured: false },
}

const TERMINAL_COMMANDS = [
  'Get-ChildItem', 'Set-Location', 'Get-Location', 'Get-Content', 'Set-Content', 'Add-Content', 'New-Item',
  'Remove-Item', 'Copy-Item', 'Move-Item', 'Rename-Item', 'Write-Output', 'Write-Host', 'Get-Date',
  'Get-History', 'Get-Process', 'Get-Help', 'Clear-Host', 'Select-String', 'Start-Process',
  'open', 'run', 'preview', 'edit', 'help', 'ai', 'cls',
]

// ---------------------------------------------------------------------------
// Storage and startup state
// ---------------------------------------------------------------------------

const STORAGE = {
  ui: 'psweb.ui.v2',
  ai: 'psweb.ai.v2',
  aiKey: 'psweb.ai-key.v2',
  chat: 'psweb.chat.v2',
  session: 'psweb.session.v2',
  previewStorage: 'psweb.preview-storage.v1',
}
const MAX_CHAT = 40
const MAX_CONTEXT_CHARS = 120000

function loadJson(key) {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function saveJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Storage can be full or blocked. The app keeps working in memory.
  }
}

function normalizeStoredMessages(value) {
  if (!Array.isArray(value)) return []
  const messages = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    if (item.role !== 'user' && item.role !== 'assistant') continue
    if (typeof item.content !== 'string') continue
    const message = {
      id: typeof item.id === 'string' ? item.id : makeId(),
      role: item.role,
      content: item.content,
    }
    if (item.error) message.error = true
    if (Array.isArray(item.applied)) message.applied = item.applied.filter((p) => typeof p === 'string')
    if (Array.isArray(item.commands)) message.commands = item.commands.filter((c) => typeof c === 'string').slice(0, 5)
    if (item.pending && Array.isArray(item.files)) {
      const files = item.files.filter((f) => f && typeof f.path === 'string' && typeof f.content === 'string')
      if (files.length) {
        message.files = files
        message.pending = true
      } else {
        message.content += '\n\n(The file changes were not applied before the page reloaded.)'
      }
    }
    messages.push(message)
  }
  return messages.slice(-MAX_CHAT)
}

const savedUi = loadJson(STORAGE.ui) ?? {}
const savedAi = loadJson(STORAGE.ai) ?? {}
const savedSession = loadJson(STORAGE.session) ?? {}

// Provider keys now live only in this tab's sessionStorage, not in localStorage.
let initialAiKey = ''
try {
  initialAiKey = sessionStorage.getItem(STORAGE.aiKey) ?? ''
} catch {
  initialAiKey = ''
}
if (!initialAiKey && typeof savedAi.apiKey === 'string' && savedAi.apiKey.trim()) {
  initialAiKey = savedAi.apiKey.trim()
  try {
    sessionStorage.setItem(STORAGE.aiKey, initialAiKey)
  } catch {
    // The key still works for this page.
  }
}
if ('apiKey' in savedAi) {
  delete savedAi.apiKey
  saveJson(STORAGE.ai, savedAi)
}

const state = {
  info: null,
  providers: { ...FALLBACK_PROVIDERS },
  tree: { name: 'workspace', path: '', type: 'dir', children: [] },
  expanded: new Set(Array.isArray(savedUi.expanded) ? savedUi.expanded.filter((p) => typeof p === 'string') : ['']),
  openFiles: [],
  activeFile: null,
  cache: new Map(),
  dirty: new Set(),
  previewPath: typeof savedUi.previewPath === 'string' ? savedUi.previewPath : null,
  previewVisible: Boolean(savedUi.previewVisible),
  aiOpen: typeof savedUi.aiOpen === 'boolean' ? savedUi.aiOpen : window.innerWidth > 1180,
  cwd: typeof savedSession.cwd === 'string' ? savedSession.cwd : null,
  sessionId: typeof savedSession.sessionId === 'string' && savedSession.sessionId ? savedSession.sessionId : makeId(),
  history: Array.isArray(savedSession.history) ? savedSession.history.filter((item) => typeof item === 'string').slice(-100) : [],
  terminalLines: [],
  diagnostics: [],
  diagnosticsFor: null,
  diagnosticsChecked: false,
  checkError: '',
  ai: {
    provider: typeof savedAi.provider === 'string' ? savedAi.provider : 'openai',
    model: typeof savedAi.model === 'string' ? savedAi.model : '',
    apiKey: initialAiKey,
    baseUrl: typeof savedAi.baseUrl === 'string' ? savedAi.baseUrl : '',
    autoApply: savedAi.autoApply !== false,
  },
  aiBusy: false,
  pendingPrompt: null,
  messages: normalizeStoredMessages(loadJson(STORAGE.chat)),
  lineQueue: [],
  processingLine: false,
}
state.expanded.add('')

// ---------------------------------------------------------------------------
// DOM references
// ---------------------------------------------------------------------------

const titleShellTab = $('title-shell-tab')
const sidebarEl = $('sidebar')
const treeEl = $('file-tree')
const workspaceDotEl = $('workspace-dot')
const sidebarFootTextEl = $('sidebar-foot-text')
const mainEl = $('main')

const tabBarEl = $('tab-bar')
const editorPathEl = $('editor-path')
const saveStateEl = $('save-state')
const btnAutofix = $('btn-autofix')
const btnRun = $('btn-run')
const diagnosticsEl = $('diagnostics')
const diagnosticsTextEl = $('diagnostics-text')
const btnFixAi = $('btn-fix-ai')
const editorEmptyEl = $('editor-empty')
const btnEmptyDemo = $('btn-empty-demo')
const btnEmptyNew = $('btn-empty-new')
const btnEmptyAi = $('btn-empty-ai')
const editorBodyEl = $('editor-body')
const gutterEl = $('gutter')
const highlightEl = $('highlight')
const codeInput = $('code-input')

const previewPaneEl = $('preview-pane')
const previewPathEl = $('preview-path')
const btnPreviewRefresh = $('btn-preview-refresh')
const btnPreviewClose = $('btn-preview-close')
const previewFrame = $('preview-frame')
const accessGateEl = $('access-gate')
const accessFormEl = $('access-form')
const accessKeyInputEl = $('access-key-input')
const accessErrorEl = $('access-error')
const btnAccessUnlockEl = $('btn-access-unlock')

const terminalResizer = $('terminal-resizer')
const terminalPaneEl = $('terminal-pane')
const termShellNameEl = $('term-shell-name')
const termActivityEl = $('term-activity')
const terminalEl = $('terminal')
const terminalOutputEl = $('terminal-output')
const terminalPromptEl = $('terminal-prompt')
const terminalInputEl = $('terminal-input')
const btnTermClear = $('btn-term-clear')

const aiPaneEl = $('ai-pane')
const aiStatusEl = $('ai-status')
const aiSetupEl = $('ai-setup')
const aiMessagesEl = $('ai-messages')
const aiSuggestionsEl = $('ai-suggestions')
const aiFormEl = $('ai-form')
const aiInputEl = $('ai-input')
const aiSendEl = $('ai-send')
const aiAutoApplyEl = $('ai-auto-apply')
const aiModalEl = $('ai-modal')
const aiProviderEl = $('ai-provider')
const aiSettingsHelpEl = $('ai-settings-help')
const aiModelEl = $('ai-model')
const aiKeyRowEl = $('ai-key-row')
const aiKeyEl = $('ai-key')
const aiEnvHintEl = $('ai-env-hint')
const aiBaseRowEl = $('ai-base-row')
const aiBaseUrlEl = $('ai-base-url')
const btnAiTestEl = $('btn-ai-test')
const aiTestResultEl = $('ai-test-result')

const statusFileEl = $('status-file')
const statusPosEl = $('status-pos')
const statusLangEl = $('status-lang')
const btnToggleAi = $('btn-toggle-ai')
const btnTogglePreview = $('btn-toggle-preview')
const btnToggleTerminal = $('btn-toggle-terminal')
const btnToggleSidebar = $('btn-toggle-sidebar')
const toastEl = $('toast')

// ---------------------------------------------------------------------------
// API, persistence and small UI feedback
// ---------------------------------------------------------------------------

async function api(path, options = {}) {
  const opts = { method: options.method ?? 'GET', headers: {} }
  if (PAGE_TOKEN) opts.headers['X-PSWeb-Token'] = PAGE_TOKEN
  const accessKey = storedAccessKey()
  if (accessKey) opts.headers['X-PSWeb-Key'] = accessKey
  if (options.body !== undefined) {
    opts.headers['Content-Type'] = 'application/json'
    opts.body = JSON.stringify(options.body)
  }
  let response
  try {
    response = await fetch(path, opts)
  } catch {
    throw new Error('Cannot reach the PSWeb server. Check that it is still running.')
  }
  let data = {}
  const text = await response.text()
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    data = { error: text || `Request failed (${response.status}).` }
  }
  if (!response.ok) {
    const error = new Error(data?.error || `Request failed (${response.status}).`)
    error.status = response.status
    error.code = typeof data?.code === 'string' ? data.code : ''
    throw error
  }
  return data
}

function saveUi() {
  saveJson(STORAGE.ui, {
    openFiles: state.openFiles,
    activeFile: state.activeFile,
    previewPath: state.previewPath,
    previewVisible: state.previewVisible,
    aiOpen: state.aiOpen,
    expanded: [...state.expanded],
  })
}

function saveSession() {
  saveJson(STORAGE.session, {
    cwd: state.cwd,
    sessionId: state.sessionId,
    history: state.history.slice(-100),
  })
}

function saveAiSettings() {
  const { apiKey, ...settings } = state.ai
  saveJson(STORAGE.ai, settings)
  try {
    if (apiKey) sessionStorage.setItem(STORAGE.aiKey, apiKey)
    else sessionStorage.removeItem(STORAGE.aiKey)
  } catch {
    // The key still works for this page.
  }
}

function showAccessGate(message = '') {
  accessErrorEl.textContent = message
  accessGateEl.hidden = false
  setTimeout(() => accessKeyInputEl.focus(), 30)
}

// Sandbox previews have no browser localStorage. Their shim sends the private
// store here, and the app keeps it per preview file so it survives a reload.
function previewStorageMap() {
  const map = loadJson(STORAGE.previewStorage)
  return map && typeof map === 'object' && !Array.isArray(map) ? map : {}
}

function loadPreviewStorage(path) {
  const value = previewStorageMap()[path]
  return typeof value === 'string' ? value : ''
}

function savePreviewStorage(path, text) {
  if (typeof text !== 'string' || text.length > 200000) return
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return
  const map = previewStorageMap()
  map[path] = text
  saveJson(STORAGE.previewStorage, map)
}

function saveChat() {
  let slim = state.messages.slice(-MAX_CHAT).map((message) => {
    const out = { id: message.id, role: message.role, content: message.content }
    if (message.error) out.error = true
    if (Array.isArray(message.applied) && message.applied.length) out.applied = message.applied
    if (Array.isArray(message.commands) && message.commands.length) out.commands = message.commands
    if (message.pending && Array.isArray(message.files) && message.files.length) {
      out.pending = true
      out.files = message.files
    }
    return out
  })
  if (JSON.stringify(slim).length > 350000) {
    // Too big for browser storage. Keep pending changes only in memory.
    slim = slim.map((message) => {
      if (!message.pending) return message
      return { ...message, pending: false, files: undefined, content: `${message.content}\n\n(File changes were not applied. Ask again to apply them.)` }
    })
  }
  saveJson(STORAGE.chat, slim)
}

let toastTimer = null
function showToast(text, isError = false) {
  if (!toastEl) return
  toastEl.textContent = text
  toastEl.classList.toggle('error', Boolean(isError))
  toastEl.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toastEl.hidden = true }, isError ? 5200 : 3400)
}

// ---------------------------------------------------------------------------
// Paths and tree helpers
// ---------------------------------------------------------------------------

function parentOf(p) {
  const text = String(p ?? '')
  const index = text.lastIndexOf('/')
  return index < 0 ? '' : text.slice(0, index)
}

function baseName(p) {
  const text = String(p ?? '')
  const index = text.lastIndexOf('/')
  return index < 0 ? text : text.slice(index + 1)
}

function isSameOrInside(path, parent) {
  if (!path || !parent) return path === parent
  return path === parent || String(path).startsWith(parent + '/')
}

function encodePath(p) {
  return String(p).split('/').map((part) => encodeURIComponent(part)).join('/')
}

function normalizeRelPath(input, base = '') {
  let raw = String(input ?? '').trim().replace(/\\/g, '/')
  if (!raw) return null
  let combined
  if (raw === '~' || raw === '~/') {
    combined = ''
    base = ''
  } else if (raw.startsWith('~/')) {
    combined = raw.slice(2)
    base = ''
  } else if (raw.startsWith('/')) {
    combined = raw.slice(1)
    base = ''
  } else {
    combined = (base ? base + '/' : '') + raw
  }
  const out = []
  for (const seg of combined.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      if (out.length === 0) return null
      out.pop()
      continue
    }
    if (seg.includes('\0')) return null
    out.push(seg)
  }
  return out.join('/')
}

function findNode(p, node = state.tree) {
  if (!p) return node
  let current = node
  for (const seg of String(p).split('/')) {
    if (!current || current.type !== 'dir' || !Array.isArray(current.children)) return null
    const lower = seg.toLowerCase()
    current = current.children.find((child) => child.name === seg) || current.children.find((child) => child.name.toLowerCase() === lower)
    if (!current) return null
  }
  return current
}

function listDir(p) {
  const node = findNode(p)
  return node && node.type === 'dir' && Array.isArray(node.children) ? node.children : null
}

function flattenTree(node = state.tree, out = []) {
  if (!node || !Array.isArray(node.children)) return out
  for (const child of node.children) {
    if (child.type === 'dir') {
      out.push({ path: child.path, type: 'dir' })
      flattenTree(child, out)
    } else {
      out.push({ path: child.path, type: 'file', size: child.size, binary: child.binary })
    }
  }
  return out
}

function findFileByPath(p) {
  const lower = String(p ?? '').replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase()
  const hit = flattenTree().find((item) => item.type === 'file' && item.path.toLowerCase() === lower)
  return hit ? hit.path : null
}

function expandAncestors(p) {
  state.expanded.add('')
  const parts = String(p ?? '').split('/').slice(0, -1)
  let current = ''
  for (const seg of parts) {
    current = current ? current + '/' + seg : seg
    state.expanded.add(current)
  }
}

function baseFolder() {
  if (state.activeFile) return parentOf(state.activeFile)
  const rel = workspaceRelFromCwd()
  return rel ?? ''
}

function relativeToRoot(root, cwd) {
  if (!root || !cwd) return null
  const norm = (value) => String(value).replace(/\\/g, '/').replace(/\/+$/, '')
  const r = norm(root)
  const a = norm(cwd)
  const rl = r.toLowerCase()
  const al = a.toLowerCase()
  if (al === rl) return ''
  if (al.startsWith(rl + '/')) return a.slice(r.length + 1)
  return null
}

function workspaceRelFromCwd() {
  const root = state.info?.workspace?.root
  if (!state.cwd) return root ? '' : null
  return root ? relativeToRoot(root, state.cwd) : null
}

function remapPaths(from, to) {
  const fix = (p) => {
    if (!p) return p
    if (p === from) return to
    if (p.startsWith(from + '/')) return to + p.slice(from.length)
    return p
  }
  state.openFiles = state.openFiles.map(fix)
  state.activeFile = fix(state.activeFile)
  state.previewPath = fix(state.previewPath)
  const next = new Set()
  for (const key of state.expanded) next.add(fix(key))
  next.add('')
  state.expanded = next
}

// ---------------------------------------------------------------------------
// Explorer
// ---------------------------------------------------------------------------

function isExpanded(path) {
  return state.expanded.has(path.toLowerCase())
}

function addExpanded(path) {
  state.expanded.add(String(path).toLowerCase())
}

function makeTreeRow({ name, path, type, depth, isRoot = false, entry = null, childCount = 0 }) {
  const row = document.createElement('div')
  row.className = 'tree-row' + (isRoot ? ' tree-root' : '')
  row.style.paddingLeft = `${10 + depth * 14}px`
  row.title = isRoot ? (state.info?.workspace?.root ?? path) : path
  row.setAttribute('role', 'treeitem')
  const isDir = type === 'dir'
  const open = isDir && isExpanded(path)
  if (!isDir && state.activeFile === path) row.classList.add('active')

  const chevron = document.createElement('span')
  chevron.className = 'tree-chevron' + (open ? ' open' : '')
  chevron.innerHTML = isDir && childCount > 0 ? iconHtml('chevron') : ''

  const icon = document.createElement('span')
  icon.className = 'tree-icon ' + (isDir ? 'tree-folder' : 'tree-file ext-' + extOf(name))
  icon.innerHTML = isDir ? iconHtml(open ? 'folderOpen' : 'folderClosed') : iconHtml('file')

  const label = document.createElement('span')
  label.className = 'tree-name'
  label.textContent = name

  row.append(chevron, icon, label)

  if (entry) {
    const actions = document.createElement('span')
    actions.className = 'tree-actions'
    const renameBtn = document.createElement('button')
    renameBtn.className = 'mini-btn'
    renameBtn.type = 'button'
    renameBtn.title = 'Rename'
    renameBtn.setAttribute('aria-label', 'Rename ' + name)
    renameBtn.innerHTML = iconHtml('pencil')
    renameBtn.addEventListener('click', (event) => {
      event.stopPropagation()
      void renameEntry(entry)
    })
    const deleteBtn = document.createElement('button')
    deleteBtn.className = 'mini-btn danger'
    deleteBtn.type = 'button'
    deleteBtn.title = 'Delete'
    deleteBtn.setAttribute('aria-label', 'Delete ' + name)
    deleteBtn.innerHTML = iconHtml('trash')
    deleteBtn.addEventListener('click', (event) => {
      event.stopPropagation()
      void deleteEntry(entry)
    })
    actions.append(renameBtn, deleteBtn)
    row.append(actions)
  }

  row.addEventListener('click', () => {
    if (isDir) {
      toggleDir(path)
    } else {
      void openFile(path, { focus: true })
    }
  })
  return row
}

function buildTreeChildren(node, depth, container) {
  if (!node || !Array.isArray(node.children)) return
  for (const child of node.children) {
    const childCount = child.type === 'dir' && Array.isArray(child.children) ? child.children.length : 0
    container.appendChild(makeTreeRow({
      name: child.name,
      path: child.path,
      type: child.type,
      depth,
      entry: child,
      childCount,
    }))
    if (child.type === 'dir' && isExpanded(child.path)) {
      buildTreeChildren(child, depth + 1, container)
    }
  }
}

function renderTree() {
  treeEl.innerHTML = ''
  const rootName = state.info?.workspace?.name || state.tree.name || 'workspace'
  const rootChildren = state.tree.children?.length ?? 0
  treeEl.appendChild(makeTreeRow({
    name: rootName,
    path: '',
    type: 'dir',
    depth: 0,
    isRoot: true,
    childCount: rootChildren,
  }))
  if (isExpanded('')) buildTreeChildren(state.tree, 1, treeEl)
  if (rootChildren === 0) {
    const hint = document.createElement('div')
    hint.className = 'tree-hint'
    hint.textContent = 'This folder is empty. Select + to make a file, or ask the AI to build an app.'
    treeEl.appendChild(hint)
  }
  if (state.tree.truncated) {
    const hint = document.createElement('div')
    hint.className = 'tree-hint'
    hint.textContent = 'Some folders are hidden because the workspace has many files.'
    treeEl.appendChild(hint)
  }
}

function toggleDir(path) {
  const key = path.toLowerCase()
  if (state.expanded.has(key)) state.expanded.delete(key)
  else state.expanded.add(key)
  renderTree()
  saveUi()
}

async function refreshTree() {
  const previousActive = state.activeFile
  try {
    const res = await api('/api/fs/tree')
    if (res.tree) state.tree = res.tree
  } catch {
    return false
  }
  const validOpen = state.openFiles.filter((p) => findNode(p)?.type === 'file')
  for (const p of state.openFiles) {
    if (!validOpen.includes(p)) {
      state.cache.delete(p)
      state.dirty.delete(p)
    }
  }
  state.openFiles = validOpen
  if (state.activeFile && findNode(state.activeFile)?.type !== 'file') {
    state.activeFile = validOpen[0] ?? null
  }
  if (state.previewPath && findNode(state.previewPath)?.type !== 'file') {
    state.previewPath = null
    state.previewVisible = false
    previewPaneEl.hidden = true
  }
  renderTree()
  renderTabs()
  renderStatus()
  saveUi()
  if (previousActive !== state.activeFile) {
    if (state.activeFile) await reloadActiveFromDisk({ force: true })
    else renderEditor()
  }
  return true
}

async function newFile() {
  const base = baseFolder()
  const answer = window.prompt(`New file path (from ${base || 'workspace root'})`, 'untitled.txt')
  if (answer === null) return
  const target = normalizeRelPath(answer, base)
  if (!target) {
    showToast('Enter a file path inside the workspace.', true)
    return
  }
  const existing = findNode(target)
  if (existing && existing.type === 'dir') {
    showToast('A folder already has that name.', true)
    return
  }
  if (existing && existing.type === 'file') {
    await openFile(existing.path, { focus: true })
    return
  }
  try {
    await api('/api/fs/file', { method: 'PUT', body: { path: target, content: '' } })
    state.cache.set(target, '')
    expandAncestors(target)
    await refreshTree()
    await openFile(target, { focus: true })
  } catch (error) {
    showToast(error.message, true)
  }
}

async function newFolder() {
  const base = baseFolder()
  const answer = window.prompt(`New folder path (from ${base || 'workspace root'})`, 'new-folder')
  if (answer === null) return
  const target = normalizeRelPath(answer, base)
  if (!target) {
    showToast('Enter a folder path inside the workspace.', true)
    return
  }
  const existing = findNode(target)
  if (existing) {
    showToast(existing.type === 'dir' ? 'A folder with that name already exists.' : 'A file with that name already exists.', true)
    return
  }
  try {
    const res = await api('/api/fs/mkdir', { method: 'POST', body: { path: target } })
    expandAncestors(res.path)
    addExpanded(res.path)
    await refreshTree()
    renderTree()
    saveUi()
  } catch (error) {
    showToast(error.message, true)
  }
}

async function renameEntry(entry) {
  const answer = window.prompt(`New name for "${entry.name}"`, entry.name)
  if (answer === null) return
  const next = answer.trim()
  if (!next || next === entry.name) return
  try {
    const res = await api('/api/fs/rename', { method: 'POST', body: { path: entry.path, newName: next } })
    const oldPath = entry.path
    const newPath = res.path
    if (state.cache.has(oldPath)) {
      const content = state.cache.get(oldPath)
      state.cache.delete(oldPath)
      state.cache.set(newPath, content)
    }
    if (state.dirty.has(oldPath)) {
      state.dirty.delete(oldPath)
      state.dirty.add(newPath)
    }
    remapPaths(oldPath, newPath)
    expandAncestors(newPath)
    await refreshTree()
    renderEditor()
    if (state.previewVisible) renderPreview()
    saveUi()
  } catch (error) {
    showToast(error.message, true)
  }
}

async function deleteEntry(entry) {
  const isDir = entry.type === 'dir'
  const message = isDir
    ? `Delete the folder "${entry.name}" and everything inside it from the real workspace?`
    : `Delete the file "${entry.name}" from the real workspace?`
  if (!window.confirm(message)) return
  try {
    await api('/api/fs/delete', { method: 'POST', body: { path: entry.path } })
    for (const path of [...state.cache.keys()]) {
      if (isSameOrInside(path, entry.path)) state.cache.delete(path)
    }
    for (const path of [...state.dirty]) {
      if (isSameOrInside(path, entry.path)) state.dirty.delete(path)
    }
    state.openFiles = state.openFiles.filter((p) => !isSameOrInside(p, entry.path))
    if (state.activeFile && isSameOrInside(state.activeFile, entry.path)) {
      state.activeFile = state.openFiles[0] ?? null
    }
    if (state.previewPath && isSameOrInside(state.previewPath, entry.path)) {
      state.previewPath = null
      state.previewVisible = false
      renderPreview()
    }
    for (const key of [...state.expanded]) {
      if (isSameOrInside(key, entry.path)) state.expanded.delete(key)
    }
    await refreshTree()
    if (state.activeFile) await reloadActiveFromDisk({ force: true })
    else renderEditor()
    renderTabs()
    renderTree()
    renderStatus()
    saveUi()
  } catch (error) {
    showToast(error.message, true)
  }
}

function collapseTree() {
  state.expanded = new Set([''])
  renderTree()
  saveUi()
}

// ---------------------------------------------------------------------------
// Editor
// ---------------------------------------------------------------------------

function isHtml(path) {
  return /\.(html?|xhtml)$/i.test(String(path ?? ''))
}

function isRunnable(path) {
  return RUNNABLE_EXT.has(extOf(path))
}

function isCheckable(path) {
  return SERVER_CHECK_EXT.has(extOf(path)) || LOCAL_CHECK_LANGS.has(languageOf(path))
}

function isCodeish(path) {
  const ext = extOf(path)
  return !['md', 'txt', 'other'].includes(ext)
}

let loadedFile = null
let currentLang = 'text'
let posText = ''
let historyIndex = -1
let draftLine = ''
let saveTimer = null
let checkTimer = null
let checkSeq = 0
let runningFile = false

function showSaveState(text, isError = false) {
  saveStateEl.textContent = text
  saveStateEl.classList.toggle('error', Boolean(isError))
}

async function saveActive() {
  clearTimeout(saveTimer)
  const path = state.activeFile
  if (!path || !state.dirty.has(path)) return true
  const content = state.cache.get(path) ?? ''
  state.dirty.delete(path)
  try {
    await api('/api/fs/file', { method: 'PUT', body: { path, content } })
    if (state.activeFile === path) {
      if (!state.dirty.has(path)) showSaveState('Saved')
    }
    return true
  } catch (error) {
    state.dirty.add(path)
    if (state.activeFile === path) showSaveState('Save failed', true)
    showToast('Could not save the file: ' + error.message, true)
    return false
  }
}

async function flushSave() {
  clearTimeout(saveTimer)
  return saveActive()
}

async function saveNow() {
  const ok = await flushSave()
  if (ok && state.activeFile) showSaveState('Saved')
  saveUi()
  saveSession()
}

async function reloadActiveFromDisk(options = {}) {
  const path = state.activeFile
  if (!path) return
  if (!options.force && state.dirty.has(path)) return
  try {
    const file = await api('/api/fs/file?path=' + encodeURIComponent(path))
    if (state.activeFile !== path) return
    const before = state.cache.get(path)
    state.cache.set(file.path, file.content)
    state.dirty.delete(path)
    if (options.force || before !== file.content) {
      codeInput.value = file.content
      updateCodeView()
      syncScroll()
      updatePosition()
      scheduleCheck(200)
    }
  } catch {
    // The file can disappear. refreshTree removes its tab.
  }
}

async function openFile(path, options = {}) {
  let target = String(path ?? '').replace(/\\/g, '/').replace(/^\/+/, '')
  if (!target) return false
  let node = findNode(target)
  if (node && node.type === 'dir') {
    expandAncestors(node.path)
    addExpanded(node.path)
    renderTree()
    saveUi()
    if (!options.quiet) showToast(`"${node.path}" is a folder. It is now open in the Explorer.`, false)
    return false
  }
  if (!node || node.type !== 'file') {
    const hit = findFileByPath(target)
    if (!hit) {
      if (!options.quiet) showToast(`Cannot find "${path}".`, true)
      return false
    }
    target = hit
  }
  if (!options.skipFlush) await flushSave()
  let content
  try {
    const file = await api('/api/fs/file?path=' + encodeURIComponent(target))
    content = file.content
    target = file.path
    state.cache.set(target, content)
  } catch (error) {
    if (!options.quiet) showToast(error.message, true)
    return false
  }
  state.dirty.delete(target)
  if (!state.openFiles.includes(target)) state.openFiles.push(target)
  state.activeFile = target
  expandAncestors(target)
  renderTree()
  renderTabs()
  renderEditor()
  renderStatus()
  saveUi()
  if (options.focus) {
    codeInput.focus()
    codeInput.scrollTop = 0
    codeInput.scrollLeft = 0
    codeInput.setSelectionRange(0, 0)
    syncScroll()
  }
  return true
}

async function setActiveFile(path) {
  if (state.activeFile === path) {
    codeInput.focus()
    return
  }
  await openFile(path, { focus: true })
}

async function closeFile(path) {
  const index = state.openFiles.indexOf(path)
  if (index < 0) return
  const wasActive = state.activeFile === path
  if (wasActive) await flushSave()
  state.openFiles.splice(index, 1)
  state.dirty.delete(path)
  state.cache.delete(path)
  if (wasActive) {
    state.activeFile = state.openFiles[Math.min(index, state.openFiles.length - 1)] ?? null
    if (state.activeFile) {
      try {
        const file = await api('/api/fs/file?path=' + encodeURIComponent(state.activeFile))
        state.cache.set(file.path, file.content)
        state.dirty.delete(state.activeFile)
      } catch {
        state.activeFile = null
      }
    }
    renderEditor()
    scheduleCheck(100)
  }
  renderTabs()
  renderTree()
  renderStatus()
  saveUi()
}

function renderTabs() {
  tabBarEl.innerHTML = ''
  for (const file of state.openFiles) {
    const tab = document.createElement('div')
    tab.className = 'editor-tab' + (state.activeFile === file ? ' active' : '')
    tab.title = file
    tab.setAttribute('role', 'tab')
    tab.setAttribute('aria-selected', state.activeFile === file ? 'true' : 'false')
    const icon = document.createElement('span')
    icon.className = 'tab-icon ext-' + extOf(file)
    icon.innerHTML = iconHtml('file')
    const label = document.createElement('span')
    label.className = 'tab-label'
    label.textContent = baseName(file)
    const close = document.createElement('button')
    close.className = 'tab-close'
    close.type = 'button'
    close.title = 'Close'
    close.setAttribute('aria-label', 'Close ' + baseName(file))
    close.innerHTML = iconHtml('close')
    close.addEventListener('click', (event) => {
      event.stopPropagation()
      void closeFile(file)
    })
    tab.append(icon, label, close)
    tab.addEventListener('click', () => { void setActiveFile(file) })
    tabBarEl.appendChild(tab)
  }
}

function updateCodeView() {
  const code = codeInput.value
  highlightEl.innerHTML = highlightCode(code, currentLang) + '\n'
  const lines = code.split('\n').length
  const numbers = []
  for (let i = 1; i <= lines; i += 1) numbers.push(String(i))
  gutterEl.textContent = numbers.join('\n')
  gutterEl.style.width = 22 + String(lines).length * 8 + 'px'
}

function syncScroll() {
  highlightEl.scrollTop = codeInput.scrollTop
  highlightEl.scrollLeft = codeInput.scrollLeft
  gutterEl.scrollTop = codeInput.scrollTop
}

function updatePosition() {
  if (!state.activeFile) {
    posText = ''
    statusPosEl.textContent = ''
    return
  }
  const value = codeInput.value
  const pos = codeInput.selectionStart ?? 0
  const before = value.slice(0, pos)
  const line = before.split('\n').length
  const col = pos - before.lastIndexOf('\n')
  posText = `Ln ${line}, Col ${col}`
  statusPosEl.textContent = posText
}

function renderEditor() {
  clearTimeout(saveTimer)
  clearTimeout(checkTimer)
  const path = state.activeFile
  if (!path) {
    loadedFile = null
    currentLang = 'text'
    state.diagnostics = []
    state.diagnosticsFor = null
    state.diagnosticsChecked = false
    checkSeq += 1
    editorBodyEl.hidden = true
    editorEmptyEl.hidden = false
    editorPathEl.textContent = 'No file open'
    saveStateEl.textContent = ''
    saveStateEl.classList.remove('error')
    btnRun.disabled = true
    btnAutofix.disabled = true
    diagnosticsEl.hidden = true
    document.title = 'PSWeb — real PowerShell coding studio'
    updatePosition()
    renderStatus()
    return
  }
  const content = state.cache.get(path) ?? ''
  loadedFile = path
  currentLang = languageOf(path)
  codeInput.value = content
  codeInput.scrollTop = 0
  codeInput.scrollLeft = 0
  editorBodyEl.hidden = false
  editorEmptyEl.hidden = true
  editorPathEl.textContent = path
  saveStateEl.textContent = ''
  saveStateEl.classList.remove('error')
  const runnable = isRunnable(path)
  btnRun.disabled = !runnable
  btnRun.title = runnable ? (isHtml(path) ? 'Preview this page (Ctrl+Enter)' : 'Run this file (Ctrl+Enter)') : 'Preview HTML pages, or run a code file. Text files cannot run.'
  btnAutofix.disabled = !isCodeish(path)
  document.title = baseName(path) + ' — PSWeb'
  state.diagnostics = []
  state.diagnosticsFor = path
  state.diagnosticsChecked = false
  state.checkError = ''
  checkSeq += 1
  diagnosticsEl.hidden = true
  updateCodeView()
  syncScroll()
  updatePosition()
  renderStatus()
  scheduleCheck(250)
}

function onEditorInput() {
  const path = state.activeFile
  if (!path) return
  const content = codeInput.value
  state.cache.set(path, content)
  state.dirty.add(path)
  updateCodeView()
  updatePosition()
  showSaveState('Saving…')
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => { void saveActive() }, 400)
  scheduleCheck(700)
}

function insertAtCursor(text, caretStart = text.length, caretEnd = caretStart) {
  const start = codeInput.selectionStart ?? codeInput.value.length
  const end = codeInput.selectionEnd ?? start
  codeInput.setRangeText(text, start, end, 'end')
  codeInput.setSelectionRange(start + caretStart, start + caretEnd)
  onEditorInput()
  updatePosition()
}

function smartEnter() {
  const value = codeInput.value
  const start = codeInput.selectionStart ?? 0
  const end = codeInput.selectionEnd ?? start
  const before = value.slice(0, start)
  const after = value.slice(end)
  const lineStart = before.lastIndexOf('\n') + 1
  const lineText = before.slice(lineStart)
  const indentMatch = /^[ \t]*/.exec(lineText)
  const indent = indentMatch ? indentMatch[0] : ''
  const trimmedBefore = before.replace(/[ \t]+$/, '')
  const prev = trimmedBefore.slice(-1)
  const next = after.slice(0, 1)
  const pairs = { '{': '}', '(': ')', '[': ']' }
  let extra = ''
  if (pairs[prev]) extra = '  '
  else if (currentLang === 'py' && trimmedBefore.trimEnd().endsWith(':')) extra = '  '
  if (pairs[prev] && next === pairs[prev]) {
    insertAtCursor('\n' + indent + extra + '\n' + indent, 1 + indent.length + extra.length)
    return
  }
  insertAtCursor('\n' + indent + extra)
}

function indentSelection(outdent) {
  const value = codeInput.value
  const start = codeInput.selectionStart ?? 0
  const end = codeInput.selectionEnd ?? start
  const lineStart = value.lastIndexOf('\n', start - 1) + 1
  let lineEnd = value.indexOf('\n', Math.max(end, start))
  if (lineEnd < 0) lineEnd = value.length
  const block = value.slice(lineStart, lineEnd)
  const lines = block.split('\n')
  const changed = lines.map((line) => {
    if (outdent) return line.replace(/^( {1,2}|\t)/, '')
    return '  ' + line
  })
  codeInput.setRangeText(changed.join('\n'), lineStart, lineEnd, 'select')
  onEditorInput()
  updatePosition()
}

// ---------------------------------------------------------------------------
// Syntax checks and auto-correct
// ---------------------------------------------------------------------------

function dedupeDiagnostics(list) {
  const seen = new Set()
  const out = []
  for (const item of list) {
    if (!item || typeof item.message !== 'string') continue
    const key = `${item.line}|${item.column}|${item.message}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      line: Math.max(1, Number(item.line) || 1),
      column: Math.max(1, Number(item.column) || 1),
      message: item.message,
      severity: item.severity === 'warning' ? 'warning' : 'error',
      source: item.source ?? 'syntax',
    })
  }
  return out.slice(0, 20)
}

function scheduleCheck(delay = 600) {
  clearTimeout(checkTimer)
  if (!state.activeFile) return
  checkTimer = setTimeout(() => { void runChecks() }, delay)
}

async function runChecks() {
  const path = state.activeFile
  if (!path) return
  if (!isCheckable(path)) {
    state.diagnostics = []
    state.diagnosticsFor = path
    state.diagnosticsChecked = false
    state.checkError = ''
    diagnosticsEl.hidden = true
    return
  }
  const content = codeInput.value
  const seq = ++checkSeq
  state.diagnosticsFor = path
  const local = localDiagnostics(content, languageOf(path))
  let serverResult = { checked: false, diagnostics: [], language: '' }
  let serverError = ''
  try {
    serverResult = await api('/api/check', { method: 'POST', body: { path, code: content } })
  } catch (error) {
    serverError = error.message
  }
  if (seq !== checkSeq || state.activeFile !== path) return
  const serverChecked = Boolean(serverResult?.checked)
  const localRan = LOCAL_CHECK_LANGS.has(languageOf(path))
  const merged = dedupeDiagnostics([...local, ...(Array.isArray(serverResult?.diagnostics) ? serverResult.diagnostics : [])])
  state.diagnostics = merged
  state.diagnosticsChecked = serverChecked || localRan
  state.checkError = serverError || ((SERVER_CHECK_EXT.has(extOf(path)) && !serverChecked) ? 'The syntax checker is not available right now.' : '')
  renderDiagnostics()
}

function renderDiagnostics() {
  const path = state.activeFile
  if (!path || !isCheckable(path)) {
    diagnosticsEl.hidden = true
    return
  }
  diagnosticsEl.hidden = false
  const count = state.diagnostics.length
  const aiReady = isAiConfigured()
  diagnosticsEl.classList.toggle('ok', count === 0 && !state.checkError)
  diagnosticsEl.classList.toggle('error', count > 0)
  diagnosticsEl.classList.toggle('info', count === 0 && Boolean(state.checkError))
  btnFixAi.hidden = count === 0
  btnFixAi.disabled = !aiReady
  btnFixAi.title = aiReady
    ? 'Ask the AI helper to fix these problems'
    : 'Add an AI provider key in AI settings to use AI fixes'
  if (count > 0) {
    const first = state.diagnostics[0]
    diagnosticsTextEl.textContent = `${count} problem${count === 1 ? '' : 's'} · Line ${first.line}: ${first.message}${count > 1 ? ` (+${count - 1} more)` : ''}`
  } else if (state.checkError) {
    diagnosticsTextEl.textContent = state.checkError
  } else {
    diagnosticsTextEl.textContent = '✓ No syntax problems found'
  }
}

function runAutofix() {
  if (!state.activeFile) return
  const before = codeInput.value
  const pos = codeInput.selectionStart ?? 0
  const result = autoFixCode(before, currentLang)
  if (!result.fixes.length) {
    showToast(state.diagnostics.length ? 'No safe auto-fix was found. Try Fix with AI.' : 'No auto-fixes needed.', false)
    return
  }
  codeInput.value = result.code
  const nextPos = Math.max(0, Math.min(pos, result.code.length))
  codeInput.setSelectionRange(nextPos, nextPos)
  onEditorInput()
  showToast('Auto-fixed: ' + result.fixes.join('; '), false)
  scheduleCheck(120)
}

function fixWithAi() {
  if (!state.activeFile) return
  if (!isAiConfigured()) {
    openAiSettings('Fix the problems in my active file.')
    showToast('Add an AI provider key first, then I can fix the code with you.', false)
    return
  }
  const lines = state.diagnostics.map((item) => `Line ${item.line}, column ${item.column}: ${item.message}`).join('\n')
  const prompt = `Fix the problems in the active file ${state.activeFile}. ${lines ? 'The editor found these problems:\n' + lines + '\n' : ''}Return the complete corrected file, then explain the fix in simple words.`
  void sendAiMessage(prompt, { autoApply: true, fromFixButton: true })
}

// ---------------------------------------------------------------------------
// Preview and running code files
// ---------------------------------------------------------------------------

let previewRenderSeq = 0

function clearPreviewFrame() {
  if (PREVIEW_MODE === 'sandbox') {
    previewFrame.removeAttribute('src')
    previewFrame.srcdoc = ''
  } else {
    previewFrame.src = 'about:blank'
  }
}

async function renderPreview() {
  previewPaneEl.hidden = !state.previewVisible
  if (!state.previewVisible || !state.previewPath) {
    previewRenderSeq += 1
    clearPreviewFrame()
    previewPathEl.textContent = ''
    return
  }
  const path = state.previewPath
  const seq = ++previewRenderSeq
  previewPathEl.textContent = path
  if (PREVIEW_MODE === 'sandbox') {
    // The sandbox has an opaque origin. Load one guarded, self-contained copy of
    // the page so it needs no app-origin requests for its CSS, JS or images.
    previewFrame.removeAttribute('src')
    try {
      const bundle = await api('/api/preview/bundle?path=' + encodeURIComponent(path))
      if (seq !== previewRenderSeq || state.previewPath !== path || !state.previewVisible) return
      const seed = encodeURIComponent(loadPreviewStorage(path) || '{}').replace(/'/g, '%27')
      previewFrame.srcdoc = String(bundle.html ?? '').replaceAll('__PSWEB_PREVIEW_SEED__', seed)
    } catch (error) {
      if (seq !== previewRenderSeq) return
      previewFrame.srcdoc = `<!doctype html><meta charset="utf-8"><body style="font-family: system-ui, sans-serif; padding: 24px; color: #17212e;">Preview could not load: ${escapeHtml(error.message)}</body>`
      showToast('Preview could not load: ' + error.message, true)
    }
    return
  }
  const origin = PREVIEW_ORIGIN || state.info?.preview?.origin || ''
  if (!origin) {
    clearPreviewFrame()
    showToast('The preview origin is not set. Restart PSWeb with PREVIEW_PORT or PREVIEW_ORIGIN.', true)
    return
  }
  previewFrame.src = `${origin}/${encodePath(path)}?t=${Date.now()}`
}

function openPreview(path) {
  const node = findNode(path)
  if (!node || node.type !== 'file') {
    showToast(`Cannot find "${path}".`, true)
    return
  }
  state.previewPath = node.path
  state.previewVisible = true
  renderPreview()
  renderStatus()
  saveUi()
}

function refreshPreview() {
  if (state.previewVisible) renderPreview()
}

function updateActivity() {
  if (!termActivityEl) return
  termActivityEl.hidden = !(state.processingLine || runningFile)
}

async function runWorkspaceFile(path) {
  if (runningFile) {
    showToast('A file is already running. Wait for it to finish.', false)
    return null
  }
  runningFile = true
  updateActivity()
  renderEditorButtonState()
  revealTerminal()
  appendTerminalEntries([{ text: `▶ Running ${path}`, kind: 'info' }])
  try {
    const res = await api('/api/run', { method: 'POST', body: { path } })
    appendTerminalEntries([{ text: `  ${res.runner}`, kind: 'info' }])
    appendTerminalEntries((res.output || []).map((line) => ({
      text: line.text,
      kind: line.stream === 'stderr' ? 'error' : line.stream === 'info' ? 'info' : 'out',
    })))
    const seconds = typeof res.durationMs === 'number' ? ` in ${(res.durationMs / 1000).toFixed(2)}s` : ''
    const summary = res.ok
      ? `✔ ${path} finished with exit code 0${seconds}`
      : `✖ ${path} finished with exit code ${res.exitCode ?? '?'}${seconds}`
    appendTerminalEntries([{ text: summary, kind: res.ok ? 'ok' : 'error' }])
    await refreshTree()
    await reloadActiveFromDisk()
    return res
  } catch (error) {
    appendTerminalEntries([{ text: `Could not run "${path}": ${error.message}`, kind: 'error' }])
    return null
  } finally {
    runningFile = false
    updateActivity()
    renderEditorButtonState()
  }
}

function renderEditorButtonState() {
  if (!state.activeFile) {
    btnRun.disabled = true
    return
  }
  btnRun.disabled = runningFile || !isRunnable(state.activeFile)
}

async function runActiveFile() {
  const path = state.activeFile
  if (!path || runningFile) return
  if (!(await flushSave())) return
  if (isHtml(path)) {
    openPreview(path)
    return
  }
  if (!isRunnable(path)) {
    showToast(`Cannot run "${baseName(path)}". Use Preview for HTML pages, or open a code file.`, true)
    return
  }
  await runWorkspaceFile(path)
}

// ---------------------------------------------------------------------------
// Terminal output, prompt and history
// ---------------------------------------------------------------------------

function cwdDisplay() {
  const root = state.info?.workspace?.root
  if (!state.cwd) return '~'
  if (root) {
    const rel = relativeToRoot(root, state.cwd)
    if (rel !== null) return rel === '' ? '~' : '~/' + rel
  }
  return state.cwd
}

function promptOf() {
  return `PS ${cwdDisplay()}> `
}

function updatePrompt() {
  terminalPromptEl.textContent = promptOf()
}

function scrollTerminal() {
  terminalEl.scrollTop = terminalEl.scrollHeight
}

function appendTerminalEntries(entries) {
  if (!entries || entries.length === 0) return
  const fragment = document.createDocumentFragment()
  for (const entry of entries) {
    const div = document.createElement('div')
    div.className = 'term-line kind-' + (entry.kind || 'out')
    const text = entry.text === undefined || entry.text === null ? '' : String(entry.text)
    div.textContent = text === '' ? ' ' : text
    fragment.appendChild(div)
    state.terminalLines.push(text)
  }
  state.terminalLines = state.terminalLines.slice(-220)
  terminalOutputEl.appendChild(fragment)
  scrollTerminal()
}

function highlightTerminalLine(line) {
  const text = String(line ?? '')
  let out = ''
  let i = 0
  let first = true
  while (i < text.length) {
    const ch = text[i]
    if (/\s/.test(ch)) {
      out += ch
      i += 1
      continue
    }
    if (ch === '#') {
      out += `<span class="hl-comment">${escapeHtml(text.slice(i))}</span>`
      break
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1
      while (j < text.length) {
        if (text[j] === '`' && ch === '"') {
          j += 2
          continue
        }
        if (text[j] === ch) {
          j += 1
          break
        }
        j += 1
      }
      out += `<span class="hl-str">${escapeHtml(text.slice(i, j))}</span>`
      i = j
      first = false
      continue
    }
    if (ch === '$') {
      const match = /^\$(?:\{[^}]+\}|[A-Za-z_][\w:]*(?:\(\))?)/.exec(text.slice(i))
      const token = match ? match[0] : '$'
      out += `<span class="hl-var">${escapeHtml(token)}</span>`
      i += token.length
      first = false
      continue
    }
    if ('|;>&'.includes(ch)) {
      out += `<span class="hl-op">${escapeHtml(ch)}</span>`
      i += 1
      continue
    }
    let j = i
    while (j < text.length && !/[\s|;>&]/.test(text[j]) && text[j] !== '"' && text[j] !== "'") j += 1
    const word = text.slice(i, j)
    if (first) out += `<span class="hl-cmd">${escapeHtml(word)}</span>`
    else if (word.startsWith('-')) out += `<span class="hl-param">${escapeHtml(word)}</span>`
    else if (/^-?\d+(\.\d+)?$/.test(word)) out += `<span class="hl-num">${escapeHtml(word)}</span>`
    else out += escapeHtml(word)
    first = false
    i = j
  }
  return out
}

function appendCommandEcho(prompt, line) {
  const div = document.createElement('div')
  div.className = 'term-line term-cmd'
  const commandHtml = String(line).trim() === '' ? '' : highlightTerminalLine(line)
  div.innerHTML = `<span class="term-prompt">${escapeHtml(prompt)}</span><span class="cmd-echo">${commandHtml}</span>`
  terminalOutputEl.appendChild(div)
  scrollTerminal()
}

function printBanner() {
  const shell = state.info?.shell
  const entries = [
    { text: 'PowerShell Web (PSWeb) 2.0 — real PowerShell, real files, AI builder', kind: 'banner-title' },
  ]
  if (shell && shell.available) {
    entries.push({ text: `${shell.name} is ready. Folders, variables and functions stay between commands.`, kind: 'banner' })
  } else if (state.info) {
    entries.push({ text: 'PowerShell was not found on this machine. See README.md to install PowerShell 7.', kind: 'error' })
  }
  if (state.info?.workspace?.root) {
    entries.push({ text: `Workspace: ${state.info.workspace.root}`, kind: 'banner' })
  }
  entries.push({ text: ' ', kind: 'banner' })
  entries.push({ text: 'Type "help" for PSWeb commands and PowerShell tips. Try "run hello.py" or "run hello-world/index.html".', kind: 'banner' })
  entries.push({ text: 'Use the AI Assistant to build apps, explain code and fix errors.', kind: 'banner' })
  entries.push({ text: ' ', kind: 'banner' })
  appendTerminalEntries(entries)
}

function clearScreen() {
  terminalOutputEl.innerHTML = ''
}

function printHelp() {
  const shellName = state.info?.shell?.available ? state.info.shell.name : 'PowerShell'
  appendTerminalEntries([
    { text: `${shellName} runs real commands in this workspace.`, kind: 'info' },
    { text: ' ', kind: 'out' },
    { text: 'REAL POWERSHELL', kind: 'banner-title' },
    { text: '  Get-ChildItem  (ls, dir)     list files and folders', kind: 'out' },
    { text: '  Set-Location   (cd)          change folder', kind: 'out' },
    { text: '  Get-Content    (cat)         show a file', kind: 'out' },
    { text: '  Set-Content, Add-Content     write or add text', kind: 'out' },
    { text: '  New-Item, Remove-Item        create or delete items', kind: 'out' },
    { text: '  Get-Process, Get-Date        real system information', kind: 'out' },
    { text: '  $x = 5; $x * 2               variables stay in this session', kind: 'out' },
    { text: '  node -v, python3 --version   run any installed program', kind: 'out' },
    { text: '  ./script.ps1                 run a PowerShell script', kind: 'out' },
    { text: ' ', kind: 'out' },
    { text: 'PSWEB COMMANDS', kind: 'banner-title' },
    { text: '  open <file>                  open a file in the editor', kind: 'out' },
    { text: '  run <file>                   preview HTML or run a code file', kind: 'out' },
    { text: '  preview <file>               open an HTML file in the preview', kind: 'out' },
    { text: '  ai <question>                ask the AI Assistant', kind: 'out' },
    { text: '  cls                          clear the terminal', kind: 'out' },
    { text: '  help                         show this help', kind: 'out' },
    { text: ' ', kind: 'out' },
    { text: 'Tip: Tab completes commands and file names. Up/Down shows old commands.', kind: 'info' },
  ])
}

function pushHistory(line) {
  if (!line) return
  if (state.history[state.history.length - 1] !== line) state.history.push(line)
  if (state.history.length > 100) state.history = state.history.slice(-100)
}

function moveCaretToEnd() {
  const length = terminalInputEl.value.length
  terminalInputEl.setSelectionRange(length, length)
}

function navigateHistory(direction) {
  const items = state.history
  if (items.length === 0) return
  if (direction < 0) {
    if (historyIndex === -1) {
      draftLine = terminalInputEl.value
      historyIndex = items.length - 1
    } else if (historyIndex > 0) {
      historyIndex -= 1
    }
    if (historyIndex >= 0) {
      terminalInputEl.value = items[historyIndex]
      moveCaretToEnd()
    }
    return
  }
  if (historyIndex === -1) return
  if (historyIndex < items.length - 1) {
    historyIndex += 1
    terminalInputEl.value = items[historyIndex]
  } else {
    historyIndex = -1
    terminalInputEl.value = draftLine
  }
  moveCaretToEnd()
}

// ---------------------------------------------------------------------------
// Terminal tab completion
// ---------------------------------------------------------------------------

function completePathCandidates(token) {
  let quote = ''
  let body = token
  if (body.startsWith('"') || body.startsWith("'")) {
    quote = body[0]
    body = body.slice(1)
  }
  const relCwd = workspaceRelFromCwd()
  if (relCwd === null) return []
  const norm = body.replace(/\\/g, '/')
  let baseDir = relCwd
  let partial = norm
  let dirPrefix = ''
  let rootPrefix = ''
  if (norm.startsWith('~/')) {
    baseDir = ''
    partial = norm.slice(2)
    rootPrefix = '~/'
  } else if (norm.startsWith('/')) {
    baseDir = ''
    partial = norm.slice(1)
    rootPrefix = '/'
  }
  const slash = partial.lastIndexOf('/')
  if (slash >= 0) {
    dirPrefix = partial.slice(0, slash + 1)
    const joined = normalizeRelPath(partial.slice(0, slash), baseDir)
    if (joined === null) return []
    baseDir = joined
    partial = partial.slice(slash + 1)
  }
  const children = listDir(baseDir)
  if (!children) return []
  const needle = partial.toLowerCase()
  const results = []
  for (const child of children) {
    if (!child.name.toLowerCase().startsWith(needle)) continue
    const isDir = child.type === 'dir'
    let completed = rootPrefix + dirPrefix + child.name + (isDir ? '/' : '')
    if (/\s/.test(completed)) completed = quote ? completed : '"' + completed + '"'
    else if (quote) completed = quote + completed + (isDir ? '' : quote)
    results.push({ text: completed, isDir })
  }
  results.sort((a, b) => a.text.localeCompare(b.text, undefined, { sensitivity: 'base' }))
  return results
}

function completeInput() {
  const value = terminalInputEl.value
  const pos = terminalInputEl.selectionStart ?? value.length
  const before = value.slice(0, pos)
  const after = value.slice(pos)
  const tokenMatch = /(?:^|\s)(\S*)$/.exec(before)
  const token = tokenMatch ? tokenMatch[1] : ''
  const tokenStart = before.length - token.length
  const prefix = before.slice(0, tokenStart)
  const isFirstWord = prefix.trim() === ''
  let candidates = []
  if (isFirstWord && !token.startsWith('-')) {
    const lower = token.toLowerCase()
    candidates = [...new Set(TERMINAL_COMMANDS.filter((name) => name.toLowerCase().startsWith(lower)))]
      .map((name) => ({ text: name, isDir: false }))
  } else if (token && !token.startsWith('-')) {
    candidates = completePathCandidates(token)
  }
  if (candidates.length === 0) return
  if (candidates.length === 1) {
    const only = candidates[0]
    const startsQuoted = only.text.startsWith('"') || only.text.startsWith("'")
    const endsQuoted = startsQuoted && only.text.length > 1 && only.text.endsWith(only.text[0]) && !only.isDir
    const addSpace = isFirstWord || only.isDir || endsQuoted || (!startsQuoted && !/\s/.test(only.text))
    const insert = only.text + (addSpace ? ' ' : '')
    terminalInputEl.value = prefix + insert + after
    const caret = prefix.length + insert.length
    terminalInputEl.setSelectionRange(caret, caret)
    return
  }
  appendCommandEcho(promptOf(), value)
  const names = candidates.map((item) => item.text)
  const width = Math.max(...names.map((name) => name.length)) + 2
  const perRow = Math.max(1, Math.floor(76 / width))
  const lines = []
  for (let i = 0; i < names.length; i += perRow) {
    lines.push(names.slice(i, i + perRow).map((name) => name.padEnd(width)).join('').trimEnd())
  }
  appendTerminalEntries(lines.map((text) => ({ text, kind: 'out' })))
}

// ---------------------------------------------------------------------------
// App commands inside the terminal (open, run, preview, ai, help, cls)
// ---------------------------------------------------------------------------

function stripQuotes(text) {
  const value = String(text ?? '').trim()
  if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
    return value.slice(1, -1)
  }
  return value
}

function parseAppCommand(line) {
  const trimmed = line.trim()
  if (/^(cls|clear|clear-host)$/i.test(trimmed)) return { type: 'clear' }
  if (/^(help|get-help)$/i.test(trimmed)) return { type: 'help' }
  const ai = /^ai(?:\s+([\s\S]+))?$/i.exec(trimmed)
  if (ai) return { type: 'ai', text: (ai[1] ?? '').trim() }
  const open = /^(?:open|edit|code)(?:\s+([\s\S]+))?$/i.exec(trimmed)
  if (open) return { type: 'open', arg: stripQuotes(open[1] ?? '') }
  const run = /^(?:run|preview|start-preview)(?:\s+([\s\S]+))?$/i.exec(trimmed)
  if (run) return { type: 'run', arg: stripQuotes(run[1] ?? '') }
  return null
}

function resolveWorkspaceTarget(input) {
  const raw = stripQuotes(input)
  if (!raw) return null
  if (raw === '~' || raw === '~/') return ''
  const root = state.info?.workspace?.root
  const norm = (value) => String(value).replace(/\\/g, '/').replace(/\/+$/, '')
  if (root && /^([A-Za-z]:[\\/]|\/)/.test(raw)) {
    const r = norm(root)
    const a = norm(raw)
    if (a.toLowerCase() === r.toLowerCase()) return ''
    if (a.toLowerCase().startsWith(r.toLowerCase() + '/')) {
      return normalizeRelPath(a.slice(r.length + 1), '')
    }
  }
  const base = workspaceRelFromCwd()
  if (base === null) return null
  return normalizeRelPath(raw, base || '')
}

function guessRunTarget() {
  const rel = workspaceRelFromCwd()
  if (rel === null) return null
  const candidates = ['index.html', 'index.htm', 'main.py', 'main.js', 'app.js', 'main.ps1', 'Main.java', 'main.go', 'main.rs', 'main.c', 'main.cpp']
  for (const name of candidates) {
    const path = rel ? `${rel}/${name}` : name
    if (findNode(path)?.type === 'file') return path
  }
  if (state.activeFile && parentOf(state.activeFile) === rel) return state.activeFile
  return null
}

async function runAppCommand(app) {
  if (app.type === 'clear') {
    clearScreen()
    return
  }
  if (app.type === 'help') {
    printHelp()
    return
  }
  if (app.type === 'ai') {
    ensureAiPaneVisible()
    if (!app.text) {
      aiInputEl.focus()
      showToast('Type a question below, or type: ai Build a todo app', false)
      return
    }
    if (!isAiConfigured()) {
      openAiSettings(app.text)
      showToast('Add an AI provider key first. Your question is ready to send.', false)
      return
    }
    void sendAiMessage(app.text)
    return
  }
  if (app.type === 'open') {
    if (!app.arg) {
      showToast('Say which file to open, for example: open hello.js', true)
      return
    }
    const target = resolveWorkspaceTarget(app.arg)
    if (target === null) {
      showToast('That path is outside the workspace. Use a file path inside the workspace.', true)
      return
    }
    if (target === '') {
      showToast('Say which file to open, for example: open hello.js', true)
      return
    }
    const hitPath = findNode(target)?.type === 'file' ? target : findFileByPath(target)
    if (!hitPath) {
      showToast(`Cannot find "${app.arg}" in the workspace.`, true)
      return
    }
    await openFile(hitPath, { focus: true })
    return
  }
  if (app.type === 'run') {
    let target = app.arg ? resolveWorkspaceTarget(app.arg) : guessRunTarget()
    if (target === null) {
      showToast('Run works on files inside the workspace. Use a path like: run hello.py', true)
      return
    }
    if (target === '') target = guessRunTarget()
    if (!target) {
      const rel = workspaceRelFromCwd()
      const hint = rel === null
        ? 'Your terminal folder is outside the workspace. Go back with: cd ' + (state.info?.workspace?.root ?? '')
        : 'No index.html or main file was found here. Say which file to run, for example: run hello.py'
      appendTerminalEntries([{ text: hint, kind: 'info' }])
      return
    }
    const hitPath = findNode(target)?.type === 'file' ? target : findFileByPath(target)
    if (!hitPath) {
      appendTerminalEntries([{ text: `Cannot find "${app.arg || target}".`, kind: 'error' }])
      return
    }
    if (isHtml(hitPath)) {
      openPreview(hitPath)
      appendTerminalEntries([{ text: `▶ Preview opened: ${hitPath}`, kind: 'info' }])
      return
    }
    if (!isRunnable(hitPath)) {
      appendTerminalEntries([{ text: `Cannot run "${hitPath}". Only HTML pages and code files such as .js, .py or .ps1 can run.`, kind: 'error' }])
      return
    }
    await flushSave()
    await runWorkspaceFile(hitPath)
  }
}

async function processTerminalLine(line) {
  const prompt = promptOf()
  appendCommandEcho(prompt, line)
  const trimmed = line.trim()
  if (!trimmed) {
    updatePrompt()
    return
  }
  pushHistory(trimmed)
  const app = parseAppCommand(trimmed)
  if (app) {
    try {
      await runAppCommand(app)
    } catch (error) {
      appendTerminalEntries([{ text: error.message, kind: 'error' }])
    }
    updatePrompt()
    scrollTerminal()
    saveUi()
    saveSession()
    return
  }
  await flushSave()
  try {
    const res = await api('/api/exec', {
      method: 'POST',
      body: { sessionId: state.sessionId, command: line, cwd: state.cwd || undefined },
    })
    if (typeof res.cwd === 'string' && res.cwd) state.cwd = res.cwd
    if (Array.isArray(res.output) && res.output.length) {
      appendTerminalEntries(res.output.map((item) => ({
        text: item.text,
        kind: item.kind === 'error' ? 'error' : 'out',
      })))
    }
    if (res.exited) {
      appendTerminalEntries([{ text: 'PowerShell exited. A new session starts with your next command.', kind: 'info' }])
    }
    await refreshTree()
    await reloadActiveFromDisk()
  } catch (error) {
    appendTerminalEntries([{ text: error.message, kind: 'error' }])
  }
  updatePrompt()
  scrollTerminal()
  saveSession()
  saveUi()
}

async function processQueue() {
  if (state.processingLine) return
  state.processingLine = true
  updateActivity()
  try {
    while (state.lineQueue.length > 0) {
      const line = state.lineQueue.shift()
      await processTerminalLine(line)
    }
  } finally {
    state.processingLine = false
    updateActivity()
    updatePrompt()
  }
}

function submitTerminalInput() {
  const line = terminalInputEl.value
  terminalInputEl.value = ''
  historyIndex = -1
  draftLine = ''
  state.lineQueue.push(line)
  void processQueue()
}

// ---------------------------------------------------------------------------
// AI Assistant: settings, chat, file changes
// ---------------------------------------------------------------------------

function providerConfig(id) {
  return state.providers[id] ?? FALLBACK_PROVIDERS[id] ?? null
}

function isAiConfigured() {
  const config = providerConfig(state.ai.provider)
  if (!config) return false
  if (state.ai.provider === 'custom' && !state.ai.baseUrl.trim()) return false
  if (config.needsKey) return Boolean(state.ai.apiKey.trim() || config.envConfigured)
  return true
}

function welcomeMessage() {
  return {
    id: makeId(),
    role: 'assistant',
    content: 'Hi! I am your PSWeb coding partner. Tell me what you want to build, or open a file and ask me to explain or fix it. I can create real files in your workspace, and you can preview or run them right away.',
  }
}

function ensureAiPaneVisible() {
  if (!state.aiOpen) {
    state.aiOpen = true
    renderStatus()
    saveUi()
  }
  renderAiMessages()
}

function updateAiUi() {
  const config = providerConfig(state.ai.provider)
  const configured = isAiConfigured()
  aiSetupEl.hidden = configured
  aiStatusEl.textContent = configured
    ? (state.ai.apiKey.trim() ? 'Ready' : config?.envConfigured ? 'Server key' : 'Local')
    : 'Setup'
  aiStatusEl.classList.toggle('ready', configured)
  aiStatusEl.classList.toggle('warn', !configured)
  aiSendEl.disabled = state.aiBusy
  aiSendEl.textContent = state.aiBusy ? 'Working…' : 'Send'
  aiAutoApplyEl.checked = state.ai.autoApply
  for (const chip of aiSuggestionsEl.querySelectorAll('.ai-chip')) chip.disabled = state.aiBusy
}

function scrollAiToBottom() {
  aiMessagesEl.scrollTop = aiMessagesEl.scrollHeight
}

function formatTextBlock(text) {
  let html = escapeHtml(text)
  html = html.replace(/`([^`\n]+)`/g, '<code>$1</code>')
  html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
  html = html.replace(/^#{1,6}\s+(.+)$/gm, '<div class="ai-heading">$1</div>')
  html = html.replace(/^\s*[-*]\s+(.+)$/gm, '<div class="ai-bullet">• $1</div>')
  html = html.replace(/\n{2,}/g, '<br><br>').replace(/\n/g, '<br>')
  return html
}

function renderMarkdown(text) {
  const parts = String(text ?? '').split('```')
  let html = ''
  for (let i = 0; i < parts.length; i += 2) {
    html += formatTextBlock(parts[i])
    if (i + 1 < parts.length) {
      const block = parts[i + 1]
      const newline = block.indexOf('\n')
      const code = newline >= 0 ? block.slice(newline + 1) : block
      html += `<pre class="ai-code"><code>${escapeHtml(code.replace(/\n$/, ''))}</code></pre>`
    }
  }
  return html
}

function makeButton(text, className) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = className
  button.textContent = text
  return button
}

function buildAiMessageElement(message) {
  const wrap = document.createElement('div')
  wrap.className = 'ai-msg ' + (message.role === 'user' ? 'user' : 'assistant') + (message.error ? ' error' : '')
  const meta = document.createElement('div')
  meta.className = 'ai-meta'
  meta.textContent = message.role === 'user' ? 'You' : '✦ PSWeb AI'
  const body = document.createElement('div')
  body.className = 'ai-text'
  body.innerHTML = renderMarkdown(message.content)
  wrap.append(meta, body)

  if (message.role !== 'assistant') return wrap

  const applied = Array.isArray(message.applied) ? message.applied : []
  const pending = Boolean(message.pending && Array.isArray(message.files) && message.files.length)
  const filePaths = pending
    ? message.files.map((file) => file.path)
    : applied.length
      ? applied
      : []
  if (filePaths.length > 0) {
    const card = document.createElement('div')
    card.className = 'ai-files'
    const title = document.createElement('div')
    title.className = 'ai-files-title'
    title.textContent = pending
      ? `Ready to save ${filePaths.length} file${filePaths.length === 1 ? '' : 's'}`
      : `File changes saved (${filePaths.length})`
    card.appendChild(title)
    for (const filePath of filePaths) {
      const row = document.createElement('div')
      row.className = 'ai-file-row'
      const name = document.createElement('code')
      name.textContent = filePath
      const openBtn = makeButton('Open', 'ai-mini-btn')
      openBtn.disabled = pending || findNode(filePath)?.type !== 'file'
      openBtn.addEventListener('click', () => { void openFile(filePath, { focus: true }) })
      row.append(name, openBtn)
      card.appendChild(row)
    }
    if (pending) {
      const actions = document.createElement('div')
      actions.className = 'ai-file-actions'
      const applyBtn = makeButton('Apply changes', 'btn primary ai-small-btn')
      applyBtn.addEventListener('click', () => {
        applyBtn.disabled = true
        void applyAiFiles(message)
      })
      const discardBtn = makeButton('Discard', 'btn ghost ai-small-btn')
      discardBtn.addEventListener('click', () => {
        message.pending = false
        message.files = []
        message.content = `${message.content}\n\nI did not apply those file changes.`
        saveChat()
        renderAiMessages()
      })
      actions.append(applyBtn, discardBtn)
      card.appendChild(actions)
    } else if (!message.error) {
      const htmlFile = applied.find((p) => isHtml(p) && findNode(p)?.type === 'file')
      if (htmlFile) {
        const previewBtn = makeButton('Open preview of ' + baseName(htmlFile), 'btn ghost ai-small-btn ai-preview-btn')
        previewBtn.addEventListener('click', () => openPreview(htmlFile))
        card.appendChild(previewBtn)
      }
    }
    wrap.appendChild(card)
  }

  if (message.applyError) {
    const errorEl = document.createElement('div')
    errorEl.className = 'ai-apply-error'
    errorEl.textContent = 'Some files could not be saved: ' + message.applyError
    wrap.appendChild(errorEl)
  }

  if (Array.isArray(message.commands) && message.commands.length) {
    for (const command of message.commands) {
      const row = document.createElement('div')
      row.className = 'ai-command-row'
      const code = document.createElement('code')
      code.textContent = command
      const runBtn = makeButton('Run', 'ai-mini-btn')
      runBtn.title = 'Run this command in the real PowerShell terminal'
      runBtn.addEventListener('click', () => {
        revealTerminal()
        state.lineQueue.push(command)
        void processQueue()
      })
      row.append(code, runBtn)
      wrap.appendChild(row)
    }
  }
  return wrap
}

function renderAiMessages() {
  aiMessagesEl.innerHTML = ''
  for (const message of state.messages) {
    aiMessagesEl.appendChild(buildAiMessageElement(message))
  }
  if (state.aiBusy) {
    const typing = document.createElement('div')
    typing.className = 'ai-msg assistant typing'
    typing.innerHTML = '<div class="ai-meta">✦ PSWeb AI</div><div class="ai-typing"><span></span><span></span><span></span> Thinking about your project…</div>'
    aiMessagesEl.appendChild(typing)
  }
  scrollAiToBottom()
}

function populateProviderSelect(selectedId) {
  const current = selectedId || aiProviderEl.value || state.ai.provider
  aiProviderEl.innerHTML = ''
  for (const [id, config] of Object.entries(state.providers)) {
    const option = document.createElement('option')
    option.value = id
    option.textContent = config.label
    aiProviderEl.appendChild(option)
  }
  if (state.providers[current]) aiProviderEl.value = current
}

function loadProviderFields(useSaved) {
  const id = aiProviderEl.value
  const config = providerConfig(id) || {}
  const envNames = Array.isArray(config.envKeyNames) ? config.envKeyNames : []
  const showKey = id !== 'ollama'
  const showBase = id === 'custom' || id === 'ollama'
  aiKeyRowEl.hidden = !showKey
  aiBaseRowEl.hidden = !showBase
  if (useSaved) {
    const sameProvider = state.ai.provider === id
    aiModelEl.value = (sameProvider && state.ai.model) || config.defaultModel || ''
    aiKeyEl.value = showKey ? state.ai.apiKey : ''
    aiBaseUrlEl.value = sameProvider && showBase ? state.ai.baseUrl : ''
  } else {
    aiModelEl.value = config.defaultModel || ''
    aiKeyEl.value = ''
    aiBaseUrlEl.value = ''
  }
  aiModelEl.placeholder = config.defaultModel || 'Model name'
  aiBaseUrlEl.placeholder = config.defaultBaseUrl || 'https://...'
  aiSettingsHelpEl.textContent = config.help || ''
  if (config.envConfigured) {
    aiEnvHintEl.textContent = `A server key is ready for ${config.label} (${envNames.join(' or ')}). You can leave the key empty.`
    aiEnvHintEl.hidden = false
  } else if (envNames.length && id !== 'ollama') {
    aiEnvHintEl.textContent = `Server key option: set ${envNames.join(' or ')} in the PSWeb environment and restart.`
    aiEnvHintEl.hidden = false
  } else {
    aiEnvHintEl.textContent = ''
    aiEnvHintEl.hidden = true
  }
}

function openAiSettings(presetPrompt) {
  if (typeof presetPrompt === 'string' && presetPrompt.trim()) state.pendingPrompt = presetPrompt.trim()
  populateProviderSelect(state.ai.provider)
  loadProviderFields(true)
  aiTestResultEl.className = 'ai-test-result'
  aiTestResultEl.textContent = ''
  aiModalEl.hidden = false
  setTimeout(() => {
    const config = providerConfig(aiProviderEl.value)
    if (config?.needsKey && !aiKeyEl.value && !config.envConfigured && !aiKeyRowEl.hidden) aiKeyEl.focus()
    else aiModelEl.focus()
  }, 30)
}

function closeAiSettings(clearPending = true) {
  aiModalEl.hidden = true
  if (clearPending) state.pendingPrompt = null
}

function saveAiSettingsFromModal() {
  const provider = aiProviderEl.value
  const config = providerConfig(provider) || {}
  const model = aiModelEl.value.trim() || config.defaultModel || ''
  const key = provider === 'ollama' ? '' : aiKeyEl.value.trim()
  const base = provider === 'custom' || provider === 'ollama' ? aiBaseUrlEl.value.trim() : ''
  if (!model) {
    showToast('Add a model name first.', true)
    aiModelEl.focus()
    return
  }
  if (config.needsKey && !key && !config.envConfigured) {
    const names = (config.envKeyNames || []).join(' or ')
    showToast(`${config.label} needs an API key. Add one here${names ? ', or set ' + names + ' on the server' : ''}.`, true)
    aiKeyEl.focus()
    return
  }
  if (provider === 'custom' && !base) {
    showToast('Add the base URL for your custom provider.', true)
    aiBaseUrlEl.focus()
    return
  }
  if (base) {
    try {
      const parsed = new URL(base)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('bad protocol')
    } catch {
      showToast('The base URL must start with http:// or https://.', true)
      aiBaseUrlEl.focus()
      return
    }
  }
  state.ai = { ...state.ai, provider, model, apiKey: key, baseUrl: base }
  saveAiSettings()
  const pending = state.pendingPrompt
  state.pendingPrompt = null
  closeAiSettings(false)
  updateAiUi()
  renderAiMessages()
  renderDiagnostics()
  showToast(isAiConfigured() ? 'AI settings saved. Your coding partner is ready.' : 'AI settings saved.', false)
  if (pending && isAiConfigured()) void sendAiMessage(pending)
}

async function testAiConnection() {
  const provider = aiProviderEl.value
  const config = providerConfig(provider) || {}
  const model = aiModelEl.value.trim() || config.defaultModel || ''
  const key = provider === 'ollama' ? '' : aiKeyEl.value.trim()
  const base = provider === 'custom' || provider === 'ollama' ? aiBaseUrlEl.value.trim() : ''
  const setResult = (kind, text) => {
    aiTestResultEl.className = 'ai-test-result' + (kind ? ' ' + kind : '')
    aiTestResultEl.textContent = text
  }
  if (!model) {
    setResult('error', 'Add a model name first.')
    aiModelEl.focus()
    return
  }
  if (config.needsKey && !key && !config.envConfigured) {
    const names = (config.envKeyNames || []).join(' or ')
    setResult('error', `Add an API key first${names ? ', or set ' + names + ' on the server' : ''}.`)
    aiKeyEl.focus()
    return
  }
  if (provider === 'custom' && !base) {
    setResult('error', 'Add the base URL first.')
    aiBaseUrlEl.focus()
    return
  }
  if (base) {
    try {
      const parsed = new URL(base)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('bad protocol')
    } catch {
      setResult('error', 'The base URL must start with http:// or https://.')
      aiBaseUrlEl.focus()
      return
    }
  }
  btnAiTestEl.disabled = true
  setResult('', 'Testing the connection…')
  try {
    const payload = {
      provider,
      model,
      messages: [{ role: 'user', content: 'Reply with the single word OK.' }],
      temperature: 0,
    }
    if (key) payload.apiKey = key
    if (base) payload.baseUrl = base
    const res = await api('/api/ai/chat', { method: 'POST', body: payload })
    const reply = String(res.text ?? '').trim().replace(/\s+/g, ' ').slice(0, 80)
    setResult('ok', `✓ Connection works with ${config.label || provider}. Reply: ${reply || '(empty)'}. Select Save settings to use it.`)
  } catch (error) {
    setResult('error', error.message)
  } finally {
    btnAiTestEl.disabled = false
  }
}

function clipText(text, max) {
  const value = String(text ?? '')
  if (value.length <= max) return value
  const head = Math.floor(max * 0.65)
  const tail = max - head
  return value.slice(0, head) + `\n... (${value.length - max} characters skipped) ...\n` + value.slice(-tail)
}

async function buildAiContext(userText) {
  const lines = []
  lines.push(`Workspace folder: ${state.info?.workspace?.root ?? 'workspace'}`)
  lines.push(`Current PowerShell folder: ${state.cwd ?? (state.info?.workspace?.root ?? 'workspace root')}`)
  const flat = flattenTree()
  const manifest = flat.slice(0, 250).map((item) => item.type === 'dir' ? item.path + '/' : `${item.path}${typeof item.size === 'number' && !item.binary ? ` (${item.size} bytes)` : ''}`).join('\n')
  lines.push('Workspace files:\n' + (manifest || '(empty)'))
  lines.push(`Open editor tabs: ${state.openFiles.join(', ') || '(none)'}`)
  if (state.activeFile) lines.push(`Active file: ${state.activeFile}`)
  if (state.diagnostics.length > 0 && state.diagnosticsFor === state.activeFile) {
    lines.push('Editor problems in the active file:\n' + state.diagnostics.map((item) => `Line ${item.line}, column ${item.column}: ${item.message}`).join('\n'))
  }
  if (state.terminalLines.length > 0) {
    lines.push('Recent terminal output:\n' + clipText(state.terminalLines.slice(-30).join('\n'), 3500))
  }
  if (state.cwd && state.info?.workspace?.root && workspaceRelFromCwd() === null) {
    lines.push('Note: the terminal folder is outside the workspace. Run commands on workspace files need a path inside the workspace or a cd back.')
  }

  const shown = new Set()
  const addFile = async (path, limit, label = '') => {
    if (!path || shown.has(path)) return
    const node = findNode(path)
    if (!node || node.type !== 'file' || node.binary) return
    if (typeof node.size === 'number' && node.size > 120000) return
    let content = path === state.activeFile && loadedFile === path ? codeInput.value : state.cache.get(path)
    if (content === undefined) {
      try {
        const file = await api('/api/fs/file?path=' + encodeURIComponent(path))
        content = file.content
      } catch {
        return
      }
    }
    shown.add(path)
    lines.push(`\n--- FILE: ${path}${label} ---\n${clipText(content, limit)}\n--- END FILE ---`)
  }

  await addFile(state.activeFile, 24000, ' (active)')
  for (const path of state.openFiles) {
    if (shown.size >= 3) break
    await addFile(path, 8000)
  }
  const lower = String(userText ?? '').toLowerCase()
  const refs = flat
    .filter((item) => item.type === 'file' && !shown.has(item.path))
    .filter((item) => {
      const p = item.path.toLowerCase()
      const name = baseName(p)
      return lower.includes(p) || (name.length > 2 && lower.includes(name))
    })
    .slice(0, 3)
  for (const item of refs) await addFile(item.path, 10000)

  return lines.join('\n').slice(0, MAX_CONTEXT_CHARS)
}

function buildSystemPrompt(context) {
  return `You are PSWeb AI, a kind, patient, practical coding partner inside PSWeb. PSWeb is a real coding studio in the browser. The user's workspace is a real folder. The terminal runs real PowerShell on this machine. Files can be run with Bun or Node (JavaScript, TypeScript), Python, PowerShell, Bash, C/C++ and other installed runtimes. HTML pages open in the preview pane.

Your job is to help the user learn and build complete, working apps. Be supportive and clear. Use simple English in your replies. Encourage the user and explain things step by step.

Always answer with ONLY one JSON object. Do not use markdown fences around the JSON. The shape is:
{"reply":"short supportive message for the user","files":[{"path":"relative/path","content":"the complete final file text"}],"commands":["optional PowerShell command"]}

Rules:
1. "reply" is shown in the chat. Use simple words. Explain what you did and what to try next. Do not put the file contents inside "reply".
2. "files" must be [] when you answer a question or explain code. When you build, change or fix code, include the COMPLETE final content of every file you create or change in this response. Never include only the changed lines.
3. File paths are relative to the workspace root with forward slashes, for example "todo-app/index.html". Never use absolute paths and never use "..".
4. For a new web app, create a folder with index.html, styles.css and app.js. Make the app complete and working with no placeholders. Use only standard HTML, CSS and JavaScript so it works in the preview. If the app needs storage, use localStorage.
5. For other languages, write a complete runnable file and a short note about how to run it.
6. If the editor problems or terminal output show an error, fix the cause.
7. "commands" is optional. Add a PowerShell command only when the user should run something, for example to install a package or run a program. Otherwise use [].
8. When the user asks a question, just answer. Do not change files unless the user asks to build or change them.
9. Do not delete files unless the user asks.
10. Return valid JSON. Escape newlines inside strings as \\n.

Project context:
${context}`
}

function parseAiResponse(raw) {
  const text = String(raw ?? '').trim()
  let data = null
  let candidate = text
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)
  if (fence) candidate = fence[1].trim()
  try {
    data = JSON.parse(candidate)
  } catch {
    data = null
  }
  if (!data) {
    const start = candidate.indexOf('{')
    const end = candidate.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try {
        data = JSON.parse(candidate.slice(start, end + 1))
      } catch {
        data = null
      }
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { reply: text, files: [], commands: [] }
  }
  const record = data
  const reply = typeof record.reply === 'string'
    ? record.reply.trim()
    : typeof record.message === 'string'
      ? record.message.trim()
      : ''
  const files = []
  if (Array.isArray(record.files)) {
    for (const item of record.files) {
      if (!item || typeof item !== 'object') continue
      if (files.length >= 20) break
      const rawPath = typeof item.path === 'string' ? item.path.trim() : ''
      const path = normalizeRelPath(rawPath, '')
      if (!path || typeof item.content !== 'string') continue
      if (item.content.length > 500000) continue
      const existing = files.findIndex((file) => file.path === path)
      if (existing >= 0) files[existing] = { path, content: item.content }
      else files.push({ path, content: item.content })
    }
  }
  const commands = Array.isArray(record.commands)
    ? record.commands.filter((c) => typeof c === 'string' && c.trim()).slice(0, 5).map((c) => c.trim())
    : []
  const fallbackReply = files.length
    ? `I made ${files.length} file change${files.length === 1 ? '' : 's'} for you.`
    : 'Done.'
  return { reply: reply || fallbackReply, files, commands }
}

async function applyAiFiles(message) {
  const files = Array.isArray(message.files) ? message.files : []
  if (files.length === 0) {
    message.pending = false
    return
  }
  const changed = []
  const failed = []
  for (const file of files) {
    try {
      await api('/api/fs/file', { method: 'PUT', body: { path: file.path, content: file.content } })
      changed.push(file.path)
      state.cache.set(file.path, file.content)
      state.dirty.delete(file.path)
      expandAncestors(file.path)
    } catch (error) {
      failed.push(`${file.path}: ${error.message}`)
    }
  }
  message.applied = [...new Set([...(Array.isArray(message.applied) ? message.applied : []), ...changed])]
  message.pending = false
  if (failed.length > 0) {
    message.applyError = failed.join('; ')
    message.content = `${message.content}\n\nI could not save every file. ${failed.join('; ')}`
  } else {
    delete message.applyError
  }
  await refreshTree()
  if (state.activeFile && changed.includes(state.activeFile)) {
    const activeContent = files.find((file) => file.path === state.activeFile)?.content
    if (typeof activeContent === 'string') {
      state.cache.set(state.activeFile, activeContent)
      state.dirty.delete(state.activeFile)
    }
    renderEditor()
  } else if (state.activeFile) {
    await reloadActiveFromDisk()
  }
  if (state.previewPath) {
    if (findNode(state.previewPath)?.type === 'file') renderPreview()
    else {
      state.previewPath = null
      state.previewVisible = false
      renderPreview()
    }
  }
  renderTabs()
  renderTree()
  renderStatus()
  renderAiMessages()
  saveChat()
  saveUi()
  if (changed.length > 0) showToast(`Saved ${changed.length} file${changed.length === 1 ? '' : 's'} to the workspace.`, false)
}

async function sendAiMessage(rawText, options = {}) {
  const text = String(rawText ?? '').trim()
  if (!text || state.aiBusy) return
  if (!isAiConfigured()) {
    state.pendingPrompt = text
    aiInputEl.value = ''
    openAiSettings(text)
    showToast('Add an AI provider key to start. Your message is ready to send.', false)
    return
  }
  ensureAiPaneVisible()
  state.pendingPrompt = null
  state.messages.push({ id: makeId(), role: 'user', content: text })
  if (state.messages.length > MAX_CHAT) state.messages = state.messages.slice(-MAX_CHAT)
  aiInputEl.value = ''
  aiInputEl.style.height = ''
  state.aiBusy = true
  updateAiUi()
  renderAiMessages()
  saveChat()

  try {
    await flushSave()
    const provider = state.ai.provider
    const config = providerConfig(provider)
    const model = state.ai.model.trim() || config?.defaultModel || ''
    const context = await buildAiContext(text)
    const systemPrompt = buildSystemPrompt(context)
    const history = state.messages
      .slice(0, -1)
      .filter((message) => !message.error)
      .slice(-12)
      .map((message) => ({ role: message.role, content: clipText(message.content, 4000) }))
    const wireMessages = [
      { role: 'system', content: systemPrompt },
      ...history,
      { role: 'user', content: text },
    ]
    const payload = { provider, model, messages: wireMessages, temperature: 0.2 }
    if (state.ai.apiKey.trim()) payload.apiKey = state.ai.apiKey.trim()
    if (state.ai.baseUrl.trim()) payload.baseUrl = state.ai.baseUrl.trim()
    const res = await api('/api/ai/chat', { method: 'POST', body: payload })
    const parsed = parseAiResponse(res.text)
    const assistant = {
      id: makeId(),
      role: 'assistant',
      content: parsed.reply || 'Done.',
      files: parsed.files,
      commands: parsed.commands,
    }
    state.messages.push(assistant)
    if (state.messages.length > MAX_CHAT) state.messages = state.messages.slice(-MAX_CHAT)
    if (assistant.files.length > 0) {
      if (options.autoApply || state.ai.autoApply) {
        await applyAiFiles(assistant)
      } else {
        assistant.pending = true
        saveChat()
        renderAiMessages()
      }
    }
  } catch (error) {
    state.messages.push({
      id: makeId(),
      role: 'assistant',
      error: true,
      content: `I could not finish that request. ${error.message}\n\nYou can check the provider, model and connection in AI settings, then try again.`,
    })
  } finally {
    state.aiBusy = false
    updateAiUi()
    saveChat()
    renderAiMessages()
    scrollAiToBottom()
  }
}

// ---------------------------------------------------------------------------
// Layout and status
// ---------------------------------------------------------------------------

function revealTerminal() {
  if (terminalPaneEl.hidden) {
    terminalPaneEl.hidden = false
    renderStatus()
    scrollTerminal()
  }
}

function renderStatus() {
  statusFileEl.textContent = state.activeFile ?? 'No file open'
  statusLangEl.textContent = state.activeFile ? languageLabel(languageOf(state.activeFile)) : '—'
  statusPosEl.textContent = state.activeFile ? posText : ''
  previewPaneEl.hidden = !state.previewVisible
  aiPaneEl.hidden = !state.aiOpen
  btnTogglePreview.classList.toggle('on', state.previewVisible)
  btnToggleAi.classList.toggle('on', state.aiOpen)
  btnToggleTerminal.classList.toggle('on', !terminalPaneEl.hidden)
  btnToggleSidebar.classList.toggle('on', !sidebarEl.hidden)
}

function refreshLayout() {
  renderStatus()
  scrollTerminal()
}

function applyInfoChrome() {
  if (state.info) {
    const shell = state.info.shell
    const shellLabel = shell?.available ? shell.name : 'PowerShell not found'
    titleShellTab.textContent = shellLabel
    termShellNameEl.textContent = shell?.available ? `${shell.name} · real` : 'PowerShell not found'
    if (state.info.workspace?.name) sidebarFootTextEl.textContent = `Real files in ${state.info.workspace.name}`
    workspaceDotEl.classList.toggle('off', !shell?.available)
  }
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

function bindEvents() {
  window.addEventListener('message', (event) => {
    if (PREVIEW_MODE !== 'sandbox') return
    if (!state.previewVisible || !state.previewPath) return
    if (event.source !== previewFrame.contentWindow) return
    const data = event.data
    if (!data || data.type !== 'psweb-preview-storage' || typeof data.storage !== 'string') return
    if (data.path !== state.previewPath) return
    savePreviewStorage(state.previewPath, data.storage)
  })

  accessFormEl.addEventListener('submit', async (event) => {
    event.preventDefault()
    const key = accessKeyInputEl.value.trim()
    if (!key) {
      accessErrorEl.textContent = 'Type the access key first.'
      accessKeyInputEl.focus()
      return
    }
    accessErrorEl.textContent = ''
    btnAccessUnlockEl.disabled = true
    btnAccessUnlockEl.textContent = 'Checking…'
    try {
      const response = await fetch('/api/info', {
        headers: { 'X-PSWeb-Token': PAGE_TOKEN, 'X-PSWeb-Key': key },
      })
      if (response.ok) {
        try {
          sessionStorage.setItem(ACCESS_STORAGE_KEY, key)
        } catch {
          // Without sessionStorage, the key is asked again after a reload.
        }
        location.reload()
        return
      }
      const data = await response.json().catch(() => ({}))
      accessErrorEl.textContent = data?.error || 'The access key was not accepted. Try again.'
      accessKeyInputEl.select()
    } catch {
      accessErrorEl.textContent = 'Cannot reach the PSWeb server. Check that it is running.'
    } finally {
      btnAccessUnlockEl.disabled = false
      btnAccessUnlockEl.textContent = 'Unlock PSWeb'
    }
  })

  $('btn-new-file').addEventListener('click', () => { void newFile() })
  $('btn-new-folder').addEventListener('click', () => { void newFolder() })
  $('btn-collapse').addEventListener('click', collapseTree)
  btnEmptyNew.addEventListener('click', () => { void newFile() })
  btnEmptyDemo.addEventListener('click', () => {
    const demo = findFileByPath('hello-world/index.html')
    if (demo) {
      void openFile(demo, { focus: true }).then((ok) => { if (ok) openPreview(demo) })
    } else {
      showToast('The hello-world demo was not found. Ask the AI to build an app instead.', false)
    }
  })
  btnEmptyAi.addEventListener('click', () => {
    ensureAiPaneVisible()
    if (!isAiConfigured()) {
      openAiSettings()
      showToast('Add an AI provider key first. Then describe the app you want to build.', false)
      return
    }
    aiInputEl.focus()
    showToast('Tell the AI what to build. For example: Build a note-taking app.', false)
  })

  codeInput.addEventListener('input', onEditorInput)
  codeInput.addEventListener('scroll', syncScroll)
  codeInput.addEventListener('click', updatePosition)
  codeInput.addEventListener('keyup', updatePosition)
  codeInput.addEventListener('select', updatePosition)
  codeInput.addEventListener('keydown', (event) => {
    if (!state.activeFile) return
    const mod = event.ctrlKey || event.metaKey
    if (event.key === 'Tab' && !mod && !event.altKey) {
      event.preventDefault()
      const start = codeInput.selectionStart ?? 0
      const end = codeInput.selectionEnd ?? start
      if (start !== end || event.shiftKey) indentSelection(event.shiftKey)
      else insertAtCursor('  ')
      return
    }
    if (event.key === 'Enter' && !mod && !event.shiftKey && !event.altKey) {
      event.preventDefault()
      smartEnter()
      return
    }
    if (mod && (event.key === 's' || event.key === 'S')) {
      event.preventDefault()
      void saveNow()
      return
    }
    if (mod && event.shiftKey && (event.key === 'f' || event.key === 'F')) {
      event.preventDefault()
      runAutofix()
      return
    }
    if (mod && event.key === 'Enter') {
      event.preventDefault()
      void runActiveFile()
      return
    }
    if (event.altKey) return

    const pairs = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'", '`': '`' }
    const closers = new Set([')', ']', '}', '"', "'", '`'])
    if (Object.prototype.hasOwnProperty.call(pairs, event.key)) {
      const start = codeInput.selectionStart ?? 0
      const end = codeInput.selectionEnd ?? start
      const selected = codeInput.value.slice(start, end)
      const nextChar = codeInput.value[end] ?? ''
      const isQuote = event.key === '"' || event.key === "'" || event.key === '`'
      const insideWord = isQuote && selected === '' && /[\w"'`]/.test(nextChar)
      if (!insideWord) {
        event.preventDefault()
        const closing = pairs[event.key]
        if (selected) insertAtCursor(event.key + selected + closing, 1, 1 + selected.length)
        else insertAtCursor(event.key + closing, 1, 1)
        return
      }
    }
    if (closers.has(event.key) && codeInput.selectionStart === codeInput.selectionEnd) {
      const pos = codeInput.selectionStart ?? 0
      if (codeInput.value[pos] === event.key) {
        event.preventDefault()
        codeInput.setSelectionRange(pos + 1, pos + 1)
        updatePosition()
        return
      }
    }
  })

  btnAutofix.addEventListener('click', runAutofix)
  btnFixAi.addEventListener('click', fixWithAi)
  btnRun.addEventListener('click', () => { void runActiveFile() })
  btnPreviewRefresh.addEventListener('click', refreshPreview)
  btnPreviewClose.addEventListener('click', () => {
    state.previewVisible = false
    previewRenderSeq += 1
    clearPreviewFrame()
    renderStatus()
    saveUi()
  })

  terminalInputEl.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      submitTerminalInput()
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      navigateHistory(-1)
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      navigateHistory(1)
      return
    }
    if (event.key === 'Tab') {
      event.preventDefault()
      completeInput()
      return
    }
    if ((event.ctrlKey || event.metaKey) && (event.key === 'l' || event.key === 'L')) {
      event.preventDefault()
      terminalInputEl.value = ''
      clearScreen()
      return
    }
    if ((event.ctrlKey || event.metaKey) && (event.key === 'c' || event.key === 'C')) {
      event.preventDefault()
      if (terminalInputEl.value !== '') {
        const div = document.createElement('div')
        div.className = 'term-line term-cmd'
        div.innerHTML = `<span class="term-prompt">${escapeHtml(promptOf())}</span><span class="cmd-echo">${highlightTerminalLine(terminalInputEl.value)}^C</span>`
        terminalOutputEl.appendChild(div)
      }
      terminalInputEl.value = ''
      historyIndex = -1
      draftLine = ''
      updatePrompt()
      scrollTerminal()
    }
  })

  terminalEl.addEventListener('mouseup', () => {
    const selection = window.getSelection()
    if (selection && selection.toString().length > 0) return
    terminalInputEl.focus()
  })

  btnTermClear.addEventListener('click', () => {
    clearScreen()
    terminalInputEl.focus()
  })

  btnTogglePreview.addEventListener('click', () => {
    if (!state.previewPath) {
      if (state.activeFile && isRunnable(state.activeFile)) {
        void runActiveFile()
        return
      }
      showToast('No preview yet. Open an HTML file and select Run, or type: run hello-world/index.html', false)
      return
    }
    state.previewVisible = !state.previewVisible
    if (state.previewVisible) {
      renderPreview()
    } else {
      previewRenderSeq += 1
      clearPreviewFrame()
    }
    renderStatus()
    saveUi()
  })
  btnToggleAi.addEventListener('click', () => {
    state.aiOpen = !state.aiOpen
    renderStatus()
    if (state.aiOpen) {
      renderAiMessages()
      aiInputEl.focus()
    }
    saveUi()
  })
  btnToggleTerminal.addEventListener('click', () => {
    terminalPaneEl.hidden = !terminalPaneEl.hidden
    renderStatus()
    if (!terminalPaneEl.hidden) {
      scrollTerminal()
      terminalInputEl.focus()
      updatePrompt()
    }
  })
  btnToggleSidebar.addEventListener('click', () => {
    sidebarEl.hidden = !sidebarEl.hidden
    renderStatus()
  })

  // Drag the bar above the terminal to change its height.
  let resizingTerminal = false
  terminalResizer.addEventListener('pointerdown', (event) => {
    resizingTerminal = true
    try {
      terminalResizer.setPointerCapture(event.pointerId)
    } catch {
      // Pointer capture is optional.
    }
    document.body.classList.add('resizing')
    event.preventDefault()
  })
  terminalResizer.addEventListener('pointermove', (event) => {
    if (!resizingTerminal) return
    const rect = mainEl.getBoundingClientRect()
    const height = Math.min(Math.max(rect.bottom - event.clientY, 130), Math.max(rect.height - 130, 130))
    terminalPaneEl.style.height = height + 'px'
    terminalPaneEl.style.flex = 'none'
    scrollTerminal()
  })
  const stopResize = (event) => {
    if (!resizingTerminal) return
    resizingTerminal = false
    document.body.classList.remove('resizing')
    try {
      terminalResizer.releasePointerCapture(event.pointerId)
    } catch {
      // Pointer capture is optional.
    }
  }
  terminalResizer.addEventListener('pointerup', stopResize)
  terminalResizer.addEventListener('pointercancel', stopResize)

  // AI panel and settings.
  aiFormEl.addEventListener('submit', (event) => {
    event.preventDefault()
    const text = aiInputEl.value.trim()
    if (!text) return
    void sendAiMessage(text)
  })
  aiInputEl.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.altKey) {
      event.preventDefault()
      aiFormEl.requestSubmit()
    }
  })
  aiInputEl.addEventListener('input', () => {
    aiInputEl.style.height = 'auto'
    aiInputEl.style.height = Math.min(aiInputEl.scrollHeight, 140) + 'px'
  })
  aiAutoApplyEl.addEventListener('change', () => {
    state.ai.autoApply = aiAutoApplyEl.checked
    saveAiSettings()
  })
  aiSuggestionsEl.addEventListener('click', (event) => {
    const button = event.target.closest('.ai-chip')
    if (!button || button.disabled) return
    void sendAiMessage(button.dataset.prompt || '')
  })
  aiSetupEl.querySelector('#btn-ai-open-settings').addEventListener('click', () => openAiSettings())
  $('btn-ai-settings').addEventListener('click', () => openAiSettings())
  $('btn-ai-new').addEventListener('click', () => {
    if (state.aiBusy) return
    state.messages = [welcomeMessage()]
    saveChat()
    renderAiMessages()
    showToast('New chat started.', false)
  })
  $('btn-ai-cancel').addEventListener('click', () => closeAiSettings(true))
  $('btn-ai-modal-close').addEventListener('click', () => closeAiSettings(true))
  aiModalEl.addEventListener('mousedown', (event) => {
    if (event.target === aiModalEl) closeAiSettings(true)
  })
  aiProviderEl.addEventListener('change', () => {
    loadProviderFields(false)
    aiTestResultEl.className = 'ai-test-result'
    aiTestResultEl.textContent = ''
  })
  btnAiTestEl.addEventListener('click', () => { void testAiConnection() })
  $('ai-settings-form').addEventListener('submit', (event) => {
    event.preventDefault()
    saveAiSettingsFromModal()
  })
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !aiModalEl.hidden) {
      closeAiSettings(true)
      return
    }
    const mod = event.ctrlKey || event.metaKey
    if (mod && (event.key === 'b' || event.key === 'B')) {
      if (event.target === codeInput || event.target === terminalInputEl || event.target === aiInputEl) return
      event.preventDefault()
      state.aiOpen = !state.aiOpen
      renderStatus()
      saveUi()
    }
  })
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

async function init() {
  if (state.messages.length === 0) state.messages.push(welcomeMessage())
  bindEvents()
  populateProviderSelect(state.ai.provider)
  renderAiMessages()
  updateAiUi()
  updatePrompt()

  try {
    const [info, treeRes] = await Promise.all([api('/api/info'), api('/api/fs/tree')])
    state.info = info
    if (info.ai && info.ai.providers) state.providers = info.ai.providers
    if (treeRes.tree) state.tree = treeRes.tree
  } catch (error) {
    if (error?.code === 'access_key_required') {
      showAccessGate(storedAccessKey() ? 'The saved access key was not accepted. Type it again.' : '')
      return
    }
    if (error?.code === 'bad_token') {
      appendTerminalEntries([{ text: 'PSWeb could not verify this page: ' + error.message, kind: 'error' }])
      showToast('The page is out of date after a server restart. Reload the page.', true)
      return
    }
    appendTerminalEntries([{ text: 'PSWeb could not reach its server: ' + error.message, kind: 'error' }])
    showToast('Cannot reach the PSWeb server. Start it with: bun run start', true)
  }

  const savedFiles = Array.isArray(savedUi.openFiles) ? savedUi.openFiles.filter((p) => typeof p === 'string') : []
  state.openFiles = []
  for (const saved of savedFiles) {
    const hit = findFileByPath(saved)
    if (hit && !state.openFiles.includes(hit)) state.openFiles.push(hit)
  }
  const savedActive = typeof savedUi.activeFile === 'string' ? findFileByPath(savedUi.activeFile) : null
  if (savedActive && state.openFiles.includes(savedActive)) state.activeFile = savedActive
  else state.activeFile = state.openFiles[0] ?? null
  if (state.activeFile) {
    try {
      const file = await api('/api/fs/file?path=' + encodeURIComponent(state.activeFile))
      state.cache.set(file.path, file.content)
      state.activeFile = file.path
    } catch {
      state.activeFile = null
    }
  }
  if (state.previewPath) {
    const hit = findFileByPath(state.previewPath)
    if (hit) state.previewPath = hit
    else {
      state.previewPath = null
      state.previewVisible = false
    }
  }
  state.previewVisible = Boolean(savedUi.previewVisible) && Boolean(state.previewPath)
  state.expanded.add('')

  applyInfoChrome()
  populateProviderSelect(state.ai.provider)
  renderTree()
  renderTabs()
  renderEditor()
  renderStatus()
  updatePrompt()
  if (state.previewVisible) renderPreview()
  renderAiMessages()
  updateAiUi()
  printBanner()
  terminalInputEl.focus()
  saveUi()
  saveSession()
}

window.addEventListener('beforeunload', () => {
  void flushSave()
  saveUi()
  saveSession()
  saveChat()
})

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') void flushSave()
})

void init()
