// A long-lived real PowerShell process. Commands are sent as base64 lines and
// run in the same session, so variables, functions and the current folder stay.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomBytes } from 'node:crypto'

const SEP = String.fromCharCode(31)
const MAX_SESSION_OUTPUT = 400_000
const QUIT_COMMAND = '__PSWEB_QUIT__'

export type PwshLine = { text: string; kind: 'out' | 'error' }

export type PwshResult = {
  output: PwshLine[]
  exitCode: number
  cwd: string
  exited: boolean
  timedOut: boolean
}

function buildLoopScript(donePrefix: string): string {
  return `
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
try { $PSStyle.OutputRendering = 'PlainText' } catch { }
try { [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false) } catch { }
try { $OutputEncoding = [Text.UTF8Encoding]::new($false) } catch { }
$__pswebDone = '${donePrefix}'
while ($true) {
  $__pswebLine = [Console]::In.ReadLine()
  if ($null -eq $__pswebLine) { break }
  if ($__pswebLine -eq '${QUIT_COMMAND}') { break }
  try {
    $__pswebSrc = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($__pswebLine))
  } catch {
    [Console]::Out.WriteLine('PSWeb: the command could not be decoded.')
    continue
  }
  $global:LASTEXITCODE = 0
  $__pswebErrs = 0
  $__pswebOk = $true
  try {
    $__pswebOut = @(
      . ([scriptblock]::Create($__pswebSrc)) *>&1 | ForEach-Object {
        if ($_ -is [System.Management.Automation.ErrorRecord]) {
          $__pswebErrs += 1
          $__pswebName = ''
          try { $__pswebName = $_.InvocationInfo.MyCommand.Name } catch { }
          if ($__pswebName) {
            $__pswebMsg = $__pswebName + ': ' + $_.Exception.Message
          } else {
            $__pswebMsg = $_.Exception.Message
          }
          Write-Output ([string][char]30 + $__pswebMsg)
        } else {
          $_
        }
      } | Out-String -Stream
    )
    $__pswebOk = $?
  } catch {
    $__pswebErrs += 1
    $__pswebOut = @([string][char]30 + 'Exception: ' + $_.Exception.Message)
    $__pswebOk = $false
  }
  foreach ($__pswebL in $__pswebOut) {
    if ($null -ne $__pswebL) { [Console]::Out.WriteLine([string]$__pswebL) }
  }
  $__pswebCode = if ($LASTEXITCODE -ne 0) { $LASTEXITCODE } elseif ($__pswebOk -and $__pswebErrs -eq 0) { 0 } else { 1 }
  $__pswebCwd = (Get-Location).Path
  [Console]::Out.WriteLine($__pswebDone + $__pswebCode + [char]31 + $__pswebCwd)
  [Console]::Out.Flush()
}
`
}

type Pending = {
  resolve: (result: PwshResult) => void
  stdout: string
  stderr: string
  timer: ReturnType<typeof setTimeout>
  timeoutMs: number
  truncated: boolean
}

export class PwshSession {
  cwd: string
  private child: ChildProcessWithoutNullStreams | null = null
  private pending: Pending | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private readonly token = randomBytes(8).toString('hex')
  private readonly donePrefix = `__PSWEB_DONE_${this.token}__`
  private closed = false

  constructor(private readonly shellPath: string, cwd: string) {
    this.cwd = cwd
  }

  run(command: string, timeoutMs = 45_000): Promise<PwshResult> {
    const next = this.queue.then(
      () => this.runOnce(command, timeoutMs),
      () => this.runOnce(command, timeoutMs),
    )
    this.queue = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  private start(): void {
    const encoded = Buffer.from(buildLoopScript(this.donePrefix), 'utf16le').toString('base64')
    const child = spawn(this.shellPath, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
      cwd: this.cwd,
      env: { ...process.env, NO_COLOR: '1', TERM: 'dumb', PAGER: 'cat' },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    this.child = child
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      if (this.child === child) this.onStdout(chunk)
    })
    child.stderr.on('data', (chunk: string) => {
      if (this.child === child) this.onStderr(chunk)
    })
    child.on('error', (error) => this.onExit(child, -1, error.message))
    child.on('exit', (code) => this.onExit(child, code ?? 1))
    child.stdin.on('error', () => {
      // The process can close between checks. The exit handler resets the session.
    })
  }

  private append(pending: Pending, chunk: string, toStderr: boolean): void {
    const key = toStderr ? 'stderr' : 'stdout'
    const current = pending[key]
    if (current.length >= MAX_SESSION_OUTPUT) {
      pending.truncated = true
      return
    }
    const next = current + chunk
    if (next.length > MAX_SESSION_OUTPUT) {
      pending.truncated = true
      pending[key] = next.slice(0, MAX_SESSION_OUTPUT)
    } else {
      pending[key] = next
    }
  }

  private onStderr(chunk: string): void {
    if (this.pending) this.append(this.pending, chunk, true)
  }

  private onStdout(chunk: string): void {
    const pending = this.pending
    if (!pending) return
    this.append(pending, chunk, false)
    const index = pending.stdout.indexOf(this.donePrefix)
    if (index < 0) return
    const afterPrefix = pending.stdout.slice(index + this.donePrefix.length)
    const newline = afterPrefix.search(/\r?\n/)
    if (newline < 0) return

    const marker = afterPrefix.slice(0, newline)
    const sep = marker.indexOf(SEP)
    if (sep < 0) return
    const code = Number.parseInt(marker.slice(0, sep), 10)
    const cwd = marker.slice(sep + 1)
    const before = pending.stdout.slice(0, index).replace(/\r?\n$/, '')
    const stderr = pending.stderr
    const truncated = pending.truncated
    const exitCode = Number.isFinite(code) ? code : 1
    if (cwd) this.cwd = cwd

    clearTimeout(pending.timer)
    this.pending = null
    pending.resolve({
      output: this.makeLines(before, stderr, truncated),
      exitCode,
      cwd: this.cwd,
      exited: false,
      timedOut: false,
    })
  }

  private makeLines(stdout: string, stderr: string, truncated: boolean): PwshLine[] {
    const lines: PwshLine[] = []
    const push = (text: string, kind: 'out' | 'error') => {
      if (!text) return
      for (const line of text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')) {
        if (kind === 'out' && line.startsWith('\u001e')) {
          lines.push({ text: line.slice(1), kind: 'error' })
        } else {
          lines.push({ text: line, kind })
        }
      }
    }
    push(stdout.replace(/\r?\n$/, ''), 'out')
    push(stderr.replace(/\s+$/, ''), 'error')
    if (truncated) lines.push({ text: '... output was cut because it was too long.', kind: 'out' })
    while (lines.length && lines[lines.length - 1].text === '') lines.pop()
    return lines
  }

  private onExit(child: ChildProcessWithoutNullStreams, code: number, errorMessage?: string): void {
    // A process that was killed after a timeout can exit after a new session
    // has started. Its late exit event must not touch the new session.
    if (this.child !== child) return
    this.child = null
    const pending = this.pending
    if (!pending) return
    clearTimeout(pending.timer)
    this.pending = null
    const lines = this.makeLines(pending.stdout.replace(/\r?\n$/, ''), pending.stderr.replace(/\s+$/, ''), pending.truncated)
    if (errorMessage) lines.push({ text: `PowerShell error: ${errorMessage}`, kind: 'error' })
    pending.resolve({
      output: lines,
      exitCode: errorMessage ? 127 : code,
      cwd: this.cwd,
      exited: !errorMessage,
      timedOut: false,
    })
  }

  private runOnce(command: string, timeoutMs: number): Promise<PwshResult> {
    return new Promise((resolve) => {
      if (this.pending) {
        resolve({
          output: [{ text: 'The PowerShell session is busy. Wait for the current command to finish.', kind: 'error' }],
          exitCode: 1,
          cwd: this.cwd,
          exited: false,
          timedOut: false,
        })
        return
      }
      if (!this.child) this.start()
      const child = this.child
      if (!child || !child.stdin.writable) {
        resolve({
          output: [{ text: 'PowerShell could not start. Check the PowerShell setup and try again.', kind: 'error' }],
          exitCode: 127,
          cwd: this.cwd,
          exited: false,
          timedOut: false,
        })
        return
      }

      const timer = setTimeout(() => {
        const pending = this.pending
        if (!pending) return
        this.pending = null
        clearTimeout(pending.timer)
        const lines = this.makeLines(pending.stdout.replace(/\r?\n$/, ''), pending.stderr.replace(/\s+$/, ''), pending.truncated)
        lines.push({ text: `The command was stopped after ${Math.round(timeoutMs / 1000)} seconds. The PowerShell session will restart.`, kind: 'error' })
        pending.resolve({
          output: lines,
          exitCode: 124,
          cwd: this.cwd,
          exited: false,
          timedOut: true,
        })
        if (this.child === child) this.child = null
        try {
          child.kill('SIGKILL')
        } catch {
          // The process may already be gone.
        }
      }, timeoutMs)

      this.pending = {
        resolve,
        stdout: '',
        stderr: '',
        timer,
        timeoutMs,
        truncated: false,
      }

      try {
        child.stdin.write(`${Buffer.from(command, 'utf8').toString('base64')}\n`)
      } catch (error) {
        const pending = this.pending
        this.pending = null
        clearTimeout(pending.timer)
        pending.resolve({
          output: [{ text: `PowerShell error: ${error instanceof Error ? error.message : String(error)}`, kind: 'error' }],
          exitCode: 1,
          cwd: this.cwd,
          exited: false,
          timedOut: false,
        })
      }
    })
  }

  close(): void {
    this.closed = true
    const child = this.child
    this.child = null
    if (!child) return
    try {
      child.stdin.write(`${QUIT_COMMAND}\n`)
      child.stdin.end()
    } catch {
      // Ignore a closed pipe.
    }
    setTimeout(() => {
      try {
        child.kill()
      } catch {
        // Ignore a closed process.
      }
    }, 600)
  }

  get isClosed(): boolean {
    return this.closed
  }
}

type PoolEntry = { session: PwshSession; lastUsed: number }

export class PwshPool {
  private sessions = new Map<string, PoolEntry>()
  private readonly maxSessions: number

  constructor(private readonly shellPath: string, maxSessions = 8) {
    this.maxSessions = maxSessions
  }

  get(sessionId: string, cwd: string): PwshSession {
    const now = Date.now()
    const existing = this.sessions.get(sessionId)
    if (existing) {
      existing.lastUsed = now
      return existing.session
    }
    if (this.sessions.size >= this.maxSessions) {
      let oldestId: string | null = null
      let oldestTime = Infinity
      for (const [id, entry] of this.sessions) {
        if (entry.lastUsed < oldestTime) {
          oldestTime = entry.lastUsed
          oldestId = id
        }
      }
      if (oldestId) {
        this.sessions.get(oldestId)?.session.close()
        this.sessions.delete(oldestId)
      }
    }
    const session = new PwshSession(this.shellPath, cwd)
    this.sessions.set(sessionId, { session, lastUsed: now })
    return session
  }

  dispose(sessionId: string): void {
    const entry = this.sessions.get(sessionId)
    if (!entry) return
    entry.session.close()
    this.sessions.delete(sessionId)
  }

  closeAll(): void {
    for (const entry of this.sessions.values()) entry.session.close()
    this.sessions.clear()
  }
}
