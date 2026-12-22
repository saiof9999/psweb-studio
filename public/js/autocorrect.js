// Safe code auto-correct and local bracket checks for the PSWeb editor.
// The server does the full syntax checks with real tools. This module adds
// deterministic fixes that are safe to apply on the client.

const PAIRS = { '(': ')', '[': ']', '{': '}' }
const CLOSERS = new Set([')', ']', '}'])

const TYPO_FIXES = [
  ['cosnole', 'console'],
  ['consoel', 'console'],
  ['consle', 'console'],
  ['fucntion', 'function'],
  ['funciton', 'function'],
  ['retrun', 'return'],
  ['docuemnt', 'document'],
  ['lenght', 'length'],
  ['addEventListner', 'addEventListener'],
  ['getElementByID', 'getElementById'],
  ['quearySelector', 'querySelector'],
  ['quereySelector', 'querySelector'],
  ['windw', 'window'],
  ['undefiend', 'undefined'],
  ['functon', 'function'],
  ['lgo', 'log'],
]

const PYTHON_BLOCK = /^(\s*)(if|elif|else|for|while|def|class|try|except|finally|with|match|case)\b(.*)$/

function normalizeLang(language) {
  const lang = String(language ?? '').toLowerCase()
  const map = {
    javascript: 'js',
    typescript: 'ts',
    jsx: 'jsx',
    tsx: 'tsx',
    python: 'py',
    powershell: 'ps1',
    shell: 'sh',
    bash: 'sh',
    'c++': 'cpp',
    ruby: 'rb',
    plaintext: 'text',
  }
  return map[lang] ?? lang
}

// Languages that the server checks with a real parser. Local checks skip them
// so the editor does not show the same problem twice.
const SERVER_CHECKED = new Set(['js', 'ts', 'jsx', 'tsx', 'json', 'py', 'ps1'])

// Languages whose bracket pairs we can check with a small scanner.
const BRACKET_LANGS = new Set(['js', 'ts', 'jsx', 'tsx', 'json', 'css', 'py', 'ps1', 'sh', 'c', 'cpp', 'go', 'rs', 'java', 'rb', 'php', 'lua', 'r'])

function lineColAt(code, index) {
  const safe = Math.max(0, Math.min(index, code.length))
  const before = code.slice(0, safe)
  const line = before.split('\n').length
  const column = safe - before.lastIndexOf('\n')
  return { line, column }
}

function scanConfig(lang) {
  if (lang === 'json') return { lineComments: [], blockComments: false, quotes: ['"'], triple: false }
  if (lang === 'css') return { lineComments: [], blockComments: true, quotes: ['"', "'"], triple: false }
  if (lang === 'py') return { lineComments: ['#'], blockComments: false, quotes: ['"', "'"], triple: true }
  if (lang === 'ps1') return { lineComments: ['#'], blockComments: true, quotes: ['"', "'"], triple: false, backtickEscape: true }
  if (lang === 'sh') return { lineComments: ['#'], blockComments: false, quotes: ['"', "'"], triple: false }
  if (lang === 'rb') return { lineComments: ['#'], blockComments: false, quotes: ['"', "'"], triple: false }
  if (lang === 'php') return { lineComments: ['//', '#'], blockComments: true, quotes: ['"', "'"], triple: false }
  if (lang === 'lua') return { lineComments: ['--'], blockComments: false, quotes: ['"', "'"], triple: false }
  if (lang === 'r') return { lineComments: ['#'], blockComments: false, quotes: ['"', "'"], triple: false }
  if (lang === 'go') return { lineComments: ['//'], blockComments: true, quotes: ['"', "'", '`'], triple: false }
  if (lang === 'rs') return { lineComments: ['//'], blockComments: true, quotes: ['"'], triple: false }
  // js, ts, jsx, tsx, c, cpp, java
  return { lineComments: ['//'], blockComments: true, quotes: ['"', "'", '`'], triple: false }
}

/**
 * Scan brackets and strings. Returns bracket errors and the closers missing at
 * the end of the text. Strings and comments are skipped.
 */
export function scanBrackets(code, language) {
  const lang = normalizeLang(language)
  const cfg = scanConfig(lang)
  if (!cfg) return { errors: [], missing: [], missingOpen: [], unclosed: [] }
  const text = String(code ?? '')
  const stack = []
  const errors = []
  const unclosed = []
  let i = 0

  const isEscape = (index, ch) => {
    if (lang === 'ps1') return text[index - 1] === '`'
    return text[index - 1] === '\\'
  }

  while (i < text.length) {
    const ch = text[i]
    const next = text[i + 1]

    // Line comments
    let matchedLine = false
    for (const marker of cfg.lineComments) {
      if (text.startsWith(marker, i)) {
        const nl = text.indexOf('\n', i)
        i = nl < 0 ? text.length : nl
        matchedLine = true
        break
      }
    }
    if (matchedLine) continue

    // Block comments
    if (cfg.blockComments && ch === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2)
      if (end < 0) {
        const pos = lineColAt(text, i)
        errors.push({ line: pos.line, column: pos.column, message: 'This comment is not closed with */.', severity: 'error', source: 'brackets' })
        break
      }
      i = end + 2
      continue
    }

    // Strings
    if (cfg.quotes.includes(ch)) {
      if (cfg.triple && text.startsWith(ch + ch + ch, i)) {
        const quote = ch + ch + ch
        const end = text.indexOf(quote, i + 3)
        if (end < 0) {
          const pos = lineColAt(text, i)
          unclosed.push({ line: pos.line, column: pos.column, message: 'This triple-quoted string is not closed.', severity: 'error', source: 'brackets' })
          break
        }
        i = end + 3
        continue
      }
      let j = i + 1
      let closed = false
      while (j < text.length) {
        const c = text[j]
        if (isEscape(j, c)) {
          j += 2
          continue
        }
        if (c === '\n' && ch !== '`') break
        if (c === ch) {
          closed = true
          break
        }
        j += 1
      }
      if (!closed) {
        const pos = lineColAt(text, i)
        unclosed.push({ line: pos.line, column: pos.column, message: `This string is not closed with ${ch}.`, severity: 'error', source: 'brackets' })
        // Skip only the opening quote and keep scanning, so one missing quote
        // does not hide every bracket after it.
        i += 1
        continue
      }
      i = j + 1
      continue
    }

    if (PAIRS[ch]) {
      const pos = lineColAt(text, i)
      stack.push({ ch, line: pos.line, column: pos.column })
      i += 1
      continue
    }
    if (CLOSERS.has(ch)) {
      const open = stack.pop()
      if (!open) {
        const pos = lineColAt(text, i)
        errors.push({ line: pos.line, column: pos.column, message: `Unexpected '${ch}'. There is no matching opening bracket.`, severity: 'error', source: 'brackets' })
      } else if (PAIRS[open.ch] !== ch) {
        const pos = lineColAt(text, i)
        errors.push({ line: pos.line, column: pos.column, message: `Expected '${PAIRS[open.ch]}' to close '${open.ch}' from line ${open.line}, but found '${ch}'.`, severity: 'error', source: 'brackets' })
      }
      i += 1
      continue
    }
    i += 1
  }

  const missingOpen = stack.map((item) => ({ ch: item.ch, closer: PAIRS[item.ch], line: item.line, column: item.column }))
  const missing = stack.map((item) => PAIRS[item.ch]).reverse()
  return { errors, missing, missingOpen, unclosed }
}

/** Local checks for languages that do not use a server-side parser. */
export function localDiagnostics(code, language) {
  const lang = normalizeLang(language)
  if (SERVER_CHECKED.has(lang) || !BRACKET_LANGS.has(lang)) return []
  const scan = scanBrackets(code, lang)
  const missing = scan.missingOpen.map((item) => ({
    line: item.line,
    column: item.column,
    message: `'${item.ch}' is not closed. Add '${item.closer}'.`,
    severity: 'error',
    source: 'brackets',
  }))
  return [...scan.unclosed, ...scan.errors, ...missing]
}

function fixTypos(text) {
  let out = text
  const fixes = []
  for (const [wrong, right] of TYPO_FIXES) {
    const regex = new RegExp(`\\b${wrong}\\b`, 'g')
    if (regex.test(out)) {
      out = out.replace(regex, right)
      fixes.push(`'${wrong}' to '${right}'`)
    }
  }
  return { text: out, fixes }
}

function fixPythonColons(text) {
  const lines = text.split('\n')
  let added = 0
  let triple = null
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (triple) {
      if (line.includes(triple)) triple = null
      continue
    }
    const hasTripleDouble = (line.match(/"""/g) ?? []).length % 2 === 1
    const hasTripleSingle = (line.match(/'''/g) ?? []).length % 2 === 1
    if (hasTripleDouble || hasTripleSingle) {
      if (hasTripleDouble) triple = '"""'
      else if (hasTripleSingle) triple = "'''"
      continue
    }
    const trimmed = line.trimStart()
    if (!trimmed || trimmed.startsWith('#')) continue
    // Skip lines with an inline comment. Adding ':' before a comment is easy
    // to get wrong, so we leave those for the user or the AI helper.
    if (trimmed.includes('#')) continue
    const match = PYTHON_BLOCK.exec(line)
    if (!match) continue
    const withoutIndent = (match[2] + match[3]).trimEnd()
    if (withoutIndent.endsWith(':')) continue
    if (/[\\,(\[{+\-*/=<>|&.]$/.test(withoutIndent)) continue
    lines[index] = line.replace(/\s+$/, '') + ':'
    added += 1
  }
  return { text: lines.join('\n'), added }
}

/**
 * Apply safe, deterministic auto-fixes. Returns the new code and a short list
 * of what changed. It never renames files and never deletes code.
 */
export function autoFixCode(code, language) {
  const lang = normalizeLang(language)
  const original = String(code ?? '')
  let out = original
  const fixes = []

  if (out.includes('\u00a0') || out.includes('\u202f') || out.includes('\u2007')) {
    out = out.replace(/[\u00a0\u202f\u2007]/g, ' ')
    fixes.push('replaced non-breaking spaces')
  }

  const withoutTrailing = out
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''))
    .join('\n')
  if (withoutTrailing !== out) {
    out = withoutTrailing
    fixes.push('removed trailing spaces')
  }

  if (['js', 'jsx', 'ts', 'tsx'].includes(lang)) {
    const typed = fixTypos(out)
    if (typed.fixes.length) {
      out = typed.text
      fixes.push(`fixed ${typed.fixes.length} common typo${typed.fixes.length === 1 ? '' : 's'} (${typed.fixes.slice(0, 3).join(', ')})`)
    }
  }

  if (lang === 'py') {
    const colons = fixPythonColons(out)
    if (colons.added > 0) {
      out = colons.text
      fixes.push(`added ${colons.added} missing colon${colons.added === 1 ? '' : 's'}`)
    }
  }

  if (BRACKET_LANGS.has(lang)) {
    const scan = scanBrackets(out, lang)
    if (scan.missing.length > 0 && scan.errors.length === 0 && scan.unclosed.length === 0) {
      out = out.replace(/\s+$/, '') + '\n' + scan.missing.join('\n') + '\n'
      fixes.push(`added missing closing bracket${scan.missing.length === 1 ? '' : 's'} (${scan.missing.join(' ')})`)
    }
    if (lang === 'json') {
      let valid = false
      try {
        JSON.parse(out)
        valid = true
      } catch {
        valid = false
      }
      if (!valid) {
        const candidate = out.replace(/,(\s*[}\]])/g, '$1')
        if (candidate !== out) {
          try {
            JSON.parse(candidate)
            out = candidate
            fixes.push('removed trailing comma(s) from JSON')
          } catch {
            // The JSON has another problem. Leave it for the user or the AI.
          }
        }
      }
    }
  }

  const tidy = out.replace(/[ \t]*\n+$/g, '').replace(/[ \t]+$/g, '')
  const next = tidy === '' ? '' : tidy + '\n'
  if (next !== out) {
    out = next
    if (out.trim() !== '') fixes.push('tidied the final newline')
  }

  if (out === original) return { code: original, fixes: [] }
  return { code: out, fixes }
}
