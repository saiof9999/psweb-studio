// Small syntax highlighter for the editor. It returns HTML with escaped text.
// Each language uses one scanner pass, so it is fast enough for typing.

export function escapeHtml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export function languageOf(path) {
  const name = String(path).toLowerCase()
  const dot = name.lastIndexOf('.')
  const ext = dot >= 0 ? name.slice(dot + 1) : ''
  switch (ext) {
    case 'html':
    case 'htm':
    case 'xml':
    case 'svg':
      return 'html'
    case 'css':
    case 'scss':
      return 'css'
    case 'js':
    case 'mjs':
    case 'cjs':
    case 'jsx':
      return 'js'
    case 'ts':
    case 'tsx':
    case 'mts':
    case 'cts':
      return 'ts'
    case 'json':
      return 'json'
    case 'md':
    case 'markdown':
      return 'md'
    case 'py':
    case 'pyw':
      return 'py'
    case 'ps1':
    case 'psm1':
    case 'psd1':
      return 'ps1'
    case 'sh':
    case 'bash':
    case 'zsh':
      return 'sh'
    case 'c':
    case 'h':
      return 'c'
    case 'cc':
    case 'cpp':
    case 'cxx':
    case 'hpp':
      return 'cpp'
    case 'go':
      return 'go'
    case 'rs':
      return 'rs'
    case 'java':
      return 'java'
    case 'rb':
      return 'rb'
    case 'php':
      return 'php'
    case 'lua':
      return 'lua'
    case 'r':
      return 'r'
    case 'yml':
    case 'yaml':
      return 'yaml'
    case 'sql':
      return 'sql'
    default:
      return 'text'
  }
}

export function languageLabel(lang) {
  switch (lang) {
    case 'html': return 'HTML'
    case 'css': return 'CSS'
    case 'js': return 'JavaScript'
    case 'ts': return 'TypeScript'
    case 'json': return 'JSON'
    case 'md': return 'Markdown'
    case 'py': return 'Python'
    case 'ps1': return 'PowerShell'
    case 'sh': return 'Shell'
    case 'c': return 'C'
    case 'cpp': return 'C++'
    case 'go': return 'Go'
    case 'rs': return 'Rust'
    case 'java': return 'Java'
    case 'rb': return 'Ruby'
    case 'php': return 'PHP'
    case 'lua': return 'Lua'
    case 'r': return 'R'
    case 'yaml': return 'YAML'
    case 'sql': return 'SQL'
    default: return 'Plain Text'
  }
}

function wrap(cls, text) {
  return `<span class="tok-${cls}">${escapeHtml(text)}</span>`
}

function highlightWithRegex(code, regex, classify) {
  let out = ''
  let last = 0
  regex.lastIndex = 0
  let match
  while ((match = regex.exec(code)) !== null) {
    if (match[0] === '') {
      regex.lastIndex += 1
      continue
    }
    out += escapeHtml(code.slice(last, match.index))
    const cls = classify(match)
    out += cls ? wrap(cls, match[0]) : escapeHtml(match[0])
    last = match.index + match[0].length
  }
  out += escapeHtml(code.slice(last))
  return out
}

const JS_KEYWORDS = new Set([
  'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default',
  'delete', 'do', 'else', 'export', 'extends', 'false', 'finally', 'for', 'from', 'function', 'get',
  'if', 'import', 'in', 'instanceof', 'let', 'new', 'null', 'of', 'return', 'set', 'static', 'super',
  'switch', 'this', 'throw', 'true', 'try', 'typeof', 'undefined', 'var', 'void', 'while', 'with', 'yield',
  'interface', 'type', 'enum', 'implements', 'private', 'public', 'protected', 'readonly', 'as', 'declare',
])

const JS_RE = /(\/\*[\s\S]*?\*\/|\/\/[^\n]*)|("(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*')|(`(?:\\[\s\S]|[^`\\])*`)|(\b(?:0[xX][\da-fA-F]+|\d+(?:\.\d+)?)\b)|(\b[A-Za-z_$][\w$]*\b)/g

function hlJs(code) {
  return highlightWithRegex(code, JS_RE, (m) => {
    if (m[1]) return 'comment'
    if (m[2]) return 'str'
    if (m[3]) return 'str'
    if (m[4]) return 'num'
    return JS_KEYWORDS.has(m[5]) ? 'kw' : null
  })
}

const CSS_RE = /(\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|em|rem|%|vh|vw|vmin|vmax|s|ms|deg|fr|ch)?\b)|(@[\w-]+)|([A-Za-z-]+)(?=\s*:)/g

function hlCss(code) {
  return highlightWithRegex(code, CSS_RE, (m) => {
    if (m[1]) return 'comment'
    if (m[2]) return 'str'
    if (m[3]) return 'num'
    if (m[4]) return 'kw'
    if (m[5]) return 'attr'
    return null
  })
}

const JSON_RE = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|\b(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b/g

function hlJson(code) {
  return highlightWithRegex(code, JSON_RE, (m) => {
    if (m[1]) return m[2] ? 'key' : 'str'
    if (m[3]) return 'kw'
    if (m[4]) return 'num'
    return null
  })
}

const PY_KEYWORDS = new Set([
  'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else',
  'except', 'False', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'None',
  'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'True', 'try', 'while', 'with', 'yield', 'match', 'case',
])
const PY_RE = /(#[^\n]*)|("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_]\w*\b)/g

function hlPy(code) {
  return highlightWithRegex(code, PY_RE, (m) => {
    if (m[1]) return 'comment'
    if (m[2]) return 'str'
    if (m[3]) return 'num'
    return PY_KEYWORDS.has(m[4]) ? 'kw' : null
  })
}

const SH_KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'fi', 'for', 'in', 'do', 'done', 'while', 'case', 'esac', 'function', 'echo', 'export', 'local', 'return', 'exit'])
const SH_RE = /(#[^\n]*)|("(?:\\.|[^"\\])*"|'[^']*')|(\b\d+\b)|(\b[A-Za-z_][\w-]*\b)/g

function hlSh(code) {
  return highlightWithRegex(code, SH_RE, (m) => {
    if (m[1]) return 'comment'
    if (m[2]) return 'str'
    if (m[3]) return 'num'
    return SH_KEYWORDS.has(m[4]) ? 'kw' : null
  })
}

const PS_KEYWORDS = new Set([
  'if', 'elseif', 'else', 'switch', 'foreach', 'for', 'while', 'do', 'until', 'function', 'param', 'return',
  'throw', 'try', 'catch', 'finally', 'break', 'continue', 'exit', 'Get-ChildItem', 'Set-Location',
  'Get-Content', 'Set-Content', 'Write-Output', 'Write-Host', 'New-Item', 'Remove-Item', 'Where-Object',
  'ForEach-Object', 'Select-Object', 'Sort-Object',
])
const PS_RE = /(#[^\n]*)|("(?:`.|[\s\S])*?"|'[^']*')|(\$[A-Za-z_][\w:]*)|(\b[A-Za-z][\w-]*\b)/g

function hlPs(code) {
  return highlightWithRegex(code, PS_RE, (m) => {
    if (m[1]) return 'comment'
    if (m[2]) return 'str'
    if (m[3]) return 'var'
    return PS_KEYWORDS.has(m[4]) ? 'kw' : null
  })
}

function hlTag(tag) {
  const m = /^<(\/?)([A-Za-z][\w:-]*)([\s\S]*?)(\/?)>$/.exec(tag)
  if (!m) return escapeHtml(tag)
  const slash = m[1]
  const name = m[2]
  const attrs = m[3]
  const selfClose = m[4]
  const attrRe = /([^\s=]+)(\s*=\s*)("[^"]*"|'[^']*'|[^\s"'>]+)?/g
  let out = escapeHtml('<' + slash) + `<span class="tok-tag">${escapeHtml(name)}</span>`
  let last = 0
  let am
  while ((am = attrRe.exec(attrs)) !== null) {
    if (am[0] === '') {
      attrRe.lastIndex += 1
      continue
    }
    out += escapeHtml(attrs.slice(last, am.index))
    out += `<span class="tok-attr">${escapeHtml(am[1])}</span>`
    if (am[2]) out += escapeHtml(am[2])
    if (am[3] !== undefined) out += `<span class="tok-str">${escapeHtml(am[3])}</span>`
    last = am.index + am[0].length
  }
  out += escapeHtml(attrs.slice(last)) + escapeHtml(selfClose) + escapeHtml('>')
  return out
}

const HTML_RE = /(<!--[\s\S]*?-->)|(<script\b[^>]*>)([\s\S]*?)(<\/script>)|(<style\b[^>]*>)([\s\S]*?)(<\/style>)|(<\/?[A-Za-z][^>]*>)/gi

function hlHtml(code) {
  const regex = new RegExp(HTML_RE.source, 'gi')
  let out = ''
  let last = 0
  let m
  while ((m = regex.exec(code)) !== null) {
    if (m[0] === '') {
      regex.lastIndex += 1
      continue
    }
    out += escapeHtml(code.slice(last, m.index))
    if (m[1]) out += `<span class="tok-comment">${escapeHtml(m[0])}</span>`
    else if (m[2]) out += hlTag(m[2]) + hlJs(m[3]) + hlTag(m[4])
    else if (m[5]) out += hlTag(m[5]) + hlCss(m[6]) + hlTag(m[7])
    else if (m[8]) out += hlTag(m[8])
    last = m.index + m[0].length
  }
  out += escapeHtml(code.slice(last))
  return out
}

function hlMarkdown(code) {
  const lines = String(code).split('\n')
  let inFence = false
  const out = lines.map((line) => {
    if (/^\s*```/.test(line)) {
      inFence = !inFence
      return `<span class="tok-str">${escapeHtml(line)}</span>`
    }
    if (inFence) return `<span class="tok-code">${escapeHtml(line)}</span>`
    let html = escapeHtml(line)
    html = html.replace(/^(\s*)(#{1,6})(\s+.*)$/, (m, space, hashes, rest) => `${space}<span class="tok-kw">${hashes}</span><span class="tok-heading">${rest}</span>`)
    html = html.replace(/(\*\*[^*]+\*\*|__[^_]+__)/g, (m) => `<span class="tok-kw">${m}</span>`)
    html = html.replace(/(`[^`]+`)/g, (m) => `<span class="tok-str">${m}</span>`)
    html = html.replace(/^(\s*)([-*+]|\d+\.)(\s)/, (m, space, bullet, after) => `${space}<span class="tok-num">${bullet}</span>${after}`)
    html = html.replace(/(\[[^\]]+\])\(([^)]+)\)/g, (m, label, target) => `<span class="tok-attr">${label}</span>(<span class="tok-str">${target}</span>)`)
    return html
  })
  return out.join('\n')
}

const C_LIKE_KEYWORDS = new Set([
  'auto', 'bool', 'break', 'case', 'catch', 'char', 'class', 'const', 'continue', 'default', 'do', 'double',
  'else', 'enum', 'extern', 'false', 'float', 'fn', 'for', 'func', 'function', 'if', 'impl', 'import', 'include',
  'int', 'interface', 'let', 'long', 'mut', 'namespace', 'new', 'nil', 'null', 'package', 'private', 'public',
  'return', 'short', 'signed', 'static', 'struct', 'switch', 'template', 'this', 'throw', 'true', 'try',
  'typedef', 'typename', 'unsigned', 'use', 'using', 'var', 'virtual', 'void', 'while', 'define',
])
const C_LIKE_RE = /(\/\*[\s\S]*?\*\/|\/\/[^\n]*)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_]\w*\b)/g

function hlCLike(code) {
  return highlightWithRegex(code, C_LIKE_RE, (m) => {
    if (m[1]) return 'comment'
    if (m[2]) return 'str'
    if (m[3]) return 'num'
    return C_LIKE_KEYWORDS.has(m[4]) ? 'kw' : null
  })
}

export function highlightCode(code, lang) {
  const text = String(code ?? '')
  try {
    switch (lang) {
      case 'html':
        return hlHtml(text)
      case 'css':
        return hlCss(text)
      case 'js':
      case 'ts':
        return hlJs(text)
      case 'json':
        return hlJson(text)
      case 'md':
        return hlMarkdown(text)
      case 'py':
        return hlPy(text)
      case 'ps1':
        return hlPs(text)
      case 'sh':
        return hlSh(text)
      case 'c':
      case 'cpp':
      case 'go':
      case 'rs':
      case 'java':
        return hlCLike(text)
      default:
        return escapeHtml(text)
    }
  } catch {
    return escapeHtml(text)
  }
}
