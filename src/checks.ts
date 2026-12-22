// Syntax checks for the editor. Each check uses a real tool on the server:
// Bun.Transpiler for JS/TS, JSON.parse for JSON, Python's ast for Python and
// the PowerShell language parser for .ps1 files.
import { spawn } from 'node:child_process'
import type { ShellInfo } from './workspace'

export type Diagnostic = {
  line: number
  column: number
  message: string
  severity: 'error' | 'warning'
  source: string
}

export type CheckResult = {
  language: string
  checked: boolean
  diagnostics: Diagnostic[]
}

function runTool(
  bin: string,
  args: string[],
  input: string,
  timeoutMs = 8000,
): Promise<{ ok: boolean; stdout: string; stderr: string; error?: string }> {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(bin, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, NO_COLOR: '1', TERM: 'dumb' },
      })
    } catch (error) {
      resolve({ ok: false, stdout: '', stderr: '', error: error instanceof Error ? error.message : String(error) })
      return
    }
    let stdout = ''
    let stderr = ''
    let done = false
    const finish = (ok: boolean, error?: string) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve({ ok, stdout, stderr, error })
    }
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch {
        // The process may have exited already.
      }
      finish(false, 'The checker took too long.')
    }, timeoutMs)
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => { stdout += chunk })
    child.stderr?.on('data', (chunk: string) => { stderr += chunk })
    child.on('error', (error) => finish(false, error.message))
    child.on('close', (code) => finish(code === 0))
    try {
      child.stdin?.end(input)
    } catch {
      // The process may have closed its input early.
    }
  })
}

function positionFromOffset(text: string, offset: number): { line: number; column: number } {
  const safe = Math.max(0, Math.min(offset, text.length))
  const before = text.slice(0, safe)
  const line = before.split('\n').length
  const column = safe - before.lastIndexOf('\n')
  return { line, column }
}

function checkWithBun(code: string, ext: string): Diagnostic[] {
  const loader =
    ext === 'ts' || ext === 'mts' || ext === 'cts'
      ? 'ts'
      : ext === 'tsx'
        ? 'tsx'
        : ext === 'jsx'
          ? 'jsx'
          : 'js'
  try {
    new Bun.Transpiler({ loader }).transformSync(code)
    return []
  } catch (error) {
    const err = error as { message?: string; position?: { line?: number; column?: number } }
    const message = String(err?.message ?? 'Syntax error').replace(/^error:\s*/i, '').trim()
    return [
      {
        line: Math.max(1, Number(err?.position?.line) || 1),
        column: Math.max(1, Number(err?.position?.column) || 1),
        message,
        severity: 'error',
        source: 'syntax',
      },
    ]
  }
}

function checkJson(code: string): Diagnostic[] {
  try {
    JSON.parse(code)
    return []
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    let line = 1
    let column = 1
    const lineCol = /line (\d+) column (\d+)/i.exec(message)
    const posMatch = /position (\d+)/i.exec(message)
    if (lineCol) {
      line = Number(lineCol[1])
      column = Number(lineCol[2])
    } else if (posMatch) {
      const pos = positionFromOffset(code, Number(posMatch[1]))
      line = pos.line
      column = pos.column
    }
    const clean = message.replace(/ in JSON at position \d+.*$/i, '').replace(/^JSON\.parse:\s*/i, '')
    return [{ line, column, message: clean, severity: 'error', source: 'json' }]
  }
}

const PYTHON_CHECK = `import ast, json, sys
try:
    ast.parse(sys.stdin.read())
    print("[]")
except SyntaxError as error:
    print(json.dumps([{
        "line": error.lineno or 1,
        "column": error.offset or 1,
        "message": error.msg or "Syntax error",
        "severity": "error",
        "source": "python"
    }]))
`

async function checkPython(code: string): Promise<CheckResult> {
  const bin = Bun.which('python3') ?? Bun.which('python')
  if (!bin) return { language: 'Python', checked: false, diagnostics: [] }
  const result = await runTool(bin, ['-c', PYTHON_CHECK], code)
  if (!result.ok) return { language: 'Python', checked: false, diagnostics: [] }
  try {
    const parsed = JSON.parse(result.stdout.trim() || '[]')
    const list = Array.isArray(parsed) ? parsed : [parsed]
    return {
      language: 'Python',
      checked: true,
      diagnostics: list.map((item: Record<string, unknown>) => ({
        line: Math.max(1, Number(item.line) || 1),
        column: Math.max(1, Number(item.column) || 1),
        message: String(item.message ?? 'Syntax error'),
        severity: 'error' as const,
        source: 'python',
      })),
    }
  } catch {
    return { language: 'Python', checked: false, diagnostics: [] }
  }
}

const PS_CHECK = `$code = [Console]::In.ReadToEnd()
$tokens = $null
$errors = $null
[System.Management.Automation.Language.Parser]::ParseInput($code, [ref]$tokens, [ref]$errors) | Out-Null
$out = @()
foreach ($item in $errors) {
  $out += @{ line = $item.Extent.StartLineNumber; column = $item.Extent.StartColumnNumber; message = $item.Message }
}
if ($out.Count -eq 0) { Write-Output '[]' } else { Write-Output (ConvertTo-Json -InputObject @($out) -Compress) }
`

async function checkPowerShell(code: string, shell: ShellInfo): Promise<CheckResult> {
  if (!shell.available || !shell.path) return { language: 'PowerShell', checked: false, diagnostics: [] }
  const encoded = Buffer.from(PS_CHECK, 'utf16le').toString('base64')
  const result = await runTool(
    shell.path,
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    code,
    10_000,
  )
  if (!result.ok) return { language: 'PowerShell', checked: false, diagnostics: [] }
  try {
    const parsed = JSON.parse(result.stdout.trim() || '[]')
    const list = Array.isArray(parsed) ? parsed : [parsed]
    return {
      language: 'PowerShell',
      checked: true,
      diagnostics: list.map((item: Record<string, unknown>) => ({
        line: Math.max(1, Number(item.line) || 1),
        column: Math.max(1, Number(item.column) || 1),
        message: String(item.message ?? 'Syntax error'),
        severity: 'error' as const,
        source: 'powershell',
      })),
    }
  } catch {
    return { language: 'PowerShell', checked: false, diagnostics: [] }
  }
}

export async function checkCode(path: string, code: string, shell: ShellInfo): Promise<CheckResult> {
  const lower = String(path ?? '').toLowerCase()
  const dot = lower.lastIndexOf('.')
  const ext = dot >= 0 ? lower.slice(dot + 1) : ''

  if (['js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx'].includes(ext)) {
    const isTs = ext === 'ts' || ext === 'tsx' || ext === 'mts' || ext === 'cts'
    return {
      language: isTs ? 'TypeScript' : 'JavaScript',
      checked: true,
      diagnostics: checkWithBun(code, ext),
    }
  }
  if (ext === 'json') {
    return { language: 'JSON', checked: true, diagnostics: checkJson(code) }
  }
  if (ext === 'py' || ext === 'pyw') {
    return checkPython(code)
  }
  if (ext === 'ps1' || ext === 'psm1' || ext === 'psd1') {
    return checkPowerShell(code, shell)
  }
  return { language: '', checked: false, diagnostics: [] }
}
