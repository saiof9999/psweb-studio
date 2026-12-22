// Real workspace helpers: safe paths, file operations, starter files and code runners.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

export class WorkspaceError extends Error {
  status: number

  constructor(message: string, status = 400) {
    super(message)
    this.name = 'WorkspaceError'
    this.status = status
  }
}

export type WorkspaceNode = {
  name: string
  path: string
  type: 'file' | 'dir'
  size?: number
  modified?: number
  binary?: boolean
  children?: WorkspaceNode[]
}

export type WorkspaceTree = {
  name: string
  path: string
  type: 'dir'
  children: WorkspaceNode[]
  truncated: boolean
}

export type ShellInfo = {
  available: boolean
  path: string | null
  version: string
  name: string
}

export type OutputLine = { text: string; stream: 'stdout' | 'stderr' | 'info' }

export type RunResult = {
  ok: boolean
  exitCode: number | null
  runner: string
  output: OutputLine[]
  durationMs: number
  timedOut: boolean
}

export type RuntimeInfo = {
  id: string
  name: string
  available: boolean
  path: string | null
  note: string
}

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.hg', '.svn', '__pycache__', '.venv', 'venv', '.next', '.nuxt', '.cache',
])
const BINARY_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'bmp', 'pdf', 'zip', 'gz', 'tgz', 'tar', 'rar', '7z',
  'exe', 'dll', 'so', 'dylib', 'bin', 'wasm', 'class', 'jar', 'mp3', 'mp4', 'wav', 'ogg', 'webm',
  'mov', 'avi', 'woff', 'woff2', 'ttf', 'otf', 'eot', 'sqlite', 'db', 'pyc', 'o', 'a', 'node',
])
const MAX_TREE_DEPTH = 8
const MAX_TREE_ENTRIES = 2500
const MAX_EDITOR_BYTES = 1_500_000
const MAX_WRITE_CHARS = 2_500_000
const MAX_OUTPUT_CHARS = 300_000
const MAX_OUTPUT_LINES = 2000
const RUN_TIMEOUT_MS = 30_000

export const STARTER_FILES: Record<string, string> = {
  'README.md': `# PSWeb workspace

This folder holds your real project files. The PSWeb Explorer edits these files,
and the terminal runs real PowerShell in this folder.

Try these:
- Preview the demo: open \`hello-world/index.html\` and select **Run**.
- Run JavaScript: type \`run hello.js\`.
- Run Python: type \`run hello.py\`.
- Make a folder: type \`mkdir my-app\`.
- Ask the AI Assistant to "Build a todo app".

Files created here also work with normal tools such as \`bun\`, \`node\`, \`python3\`
and \`gcc\`.
`,
  'hello.js': `// Run this file from the terminal: run hello.js
const name = "builder";
const languages = ["PowerShell", "JavaScript", "Python", "C"];

console.log(\`Hello, \${name}! This JavaScript runs on real Bun.\`);
console.log("PSWeb can run:", languages.join(", "));
console.log("Current time:", new Date().toISOString());
`,
  'hello.py': `# Run this file from the terminal: run hello.py
import platform
import sys

print("Hello from real Python!")
print("Python version:", sys.version.split()[0])
print("Operating system:", platform.system())
for number in range(1, 4):
    print(f"  {number} squared is {number ** 2}")
`,
  'hello-world/index.html': `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Hello from PSWeb</title>
  <link rel="stylesheet" href="styles.css">
</head>
<body>
  <main class="card">
    <p class="eyebrow">PSWeb starter</p>
    <h1>Hello, world!</h1>
    <p>This page is a real file in your workspace. Edit it, then press Run again.</p>
    <button id="count-btn" type="button">You clicked 0 times</button>
    <p id="message" class="message">The counter lives in app.js.</p>
  </main>
  <script src="app.js"></script>
</body>
</html>
`,
  'hello-world/styles.css': `:root {
  color-scheme: light;
  font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
}

*, *::before, *::after {
  box-sizing: border-box;
}

body {
  margin: 0;
  min-height: 100vh;
  display: grid;
  place-items: center;
  background: linear-gradient(135deg, #0b2a5b, #1e5aa8);
  color: #17212e;
}

.card {
  width: min(460px, calc(100% - 40px));
  padding: 32px;
  border-radius: 18px;
  background: #fff;
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.3);
}

.eyebrow {
  margin: 0 0 4px;
  color: #1f6feb;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
}

h1 {
  margin: 0 0 12px;
  font-size: 34px;
}

button {
  margin-top: 8px;
  padding: 11px 18px;
  border: 0;
  border-radius: 10px;
  background: #1f6feb;
  color: #fff;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
}

button:hover {
  background: #1558c0;
}

.message {
  margin: 14px 0 0;
  color: #5a6a7e;
  font-size: 14px;
}
`,
  'hello-world/app.js': `const button = document.getElementById("count-btn");
const message = document.getElementById("message");
let count = 0;

button.addEventListener("click", () => {
  count += 1;
  button.textContent = \`You clicked \${count} \${count === 1 ? "time" : "times"}\`;
  message.textContent = count >= 5 ? "Great job! You found the click counter." : "Keep clicking to test the page.";
});
`,
}

function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

function safeRealpath(target: string): string {
  try {
    return realpathSync(target)
  } catch {
    return path.resolve(target)
  }
}

/** Resolve a workspace-relative path and make sure it stays inside the workspace. */
export function resolveInWorkspace(root: string, relativePath: string): string {
  if (typeof relativePath !== 'string') throw new WorkspaceError('A path is required.', 400)
  if (relativePath.includes('\0')) throw new WorkspaceError('The path is not valid.', 400)
  const clean = relativePath.replace(/\\/g, '/').replace(/^\/+/, '')
  const abs = path.resolve(root, clean)
  if (!isInside(root, abs)) throw new WorkspaceError('That path is outside the workspace.', 403)

  const realRoot = safeRealpath(root)
  let probe = abs
  while (!existsSync(probe)) {
    const parent = path.dirname(probe)
    if (parent === probe) break
    probe = parent
  }
  if (!isInside(realRoot, safeRealpath(probe))) {
    throw new WorkspaceError('That path is outside the workspace.', 403)
  }
  return abs
}

/** Workspace-relative POSIX path for an absolute path, or null when it is outside. */
export function relativeIfInside(root: string, absolutePath: string): string | null {
  if (typeof absolutePath !== 'string' || !path.isAbsolute(absolutePath)) return null
  const rel = path.relative(path.resolve(root), path.resolve(absolutePath))
  if (rel === '') return ''
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null
  return rel.split(path.sep).join('/')
}

export function relativeFromRoot(root: string, absolutePath: string): string {
  return path.relative(root, absolutePath).split(path.sep).join('/')
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await stat(target)
    return true
  } catch {
    return false
  }
}

/** Create the workspace folder and the starter files that do not exist yet. */
export async function ensureWorkspace(root: string): Promise<void> {
  await mkdir(root, { recursive: true })
  for (const [rel, content] of Object.entries(STARTER_FILES)) {
    const abs = resolveInWorkspace(root, rel)
    if (await pathExists(abs)) continue
    await mkdir(path.dirname(abs), { recursive: true })
    await writeFile(abs, content, 'utf8')
  }
}

/** Read the workspace tree. Large or generated folders are skipped. */
export async function buildTree(root: string): Promise<WorkspaceTree> {
  let count = 0
  let truncated = false

  async function walk(absDir: string, relDir: string, depth: number): Promise<WorkspaceNode[]> {
    let entries
    try {
      entries = await readdir(absDir, { withFileTypes: true })
    } catch {
      return []
    }
    entries = entries
      .filter((entry) => entry.name !== '.DS_Store')
      .sort((a, b) => {
        const aDir = a.isDirectory() ? 0 : 1
        const bDir = b.isDirectory() ? 0 : 1
        if (aDir !== bDir) return aDir - bDir
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
      })

    const children: WorkspaceNode[] = []
    for (const entry of entries) {
      if (count >= MAX_TREE_ENTRIES) {
        truncated = true
        break
      }
      if (entry.isSymbolicLink()) continue
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name
      const childAbs = path.join(absDir, entry.name)
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue
        count += 1
        const childrenOfDir =
          depth >= MAX_TREE_DEPTH
            ? []
            : await walk(childAbs, rel, depth + 1)
        children.push({ name: entry.name, path: rel, type: 'dir', children: childrenOfDir })
      } else if (entry.isFile()) {
        count += 1
        let size = 0
        let modified = 0
        try {
          const info = await stat(childAbs)
          size = info.size
          modified = info.mtimeMs
        } catch {
          // The file can disappear while we list. Keep the entry with zero size.
        }
        children.push({
          name: entry.name,
          path: rel,
          type: 'file',
          size,
          modified,
          binary: BINARY_EXTENSIONS.has(extensionOf(entry.name)),
        })
      }
    }
    return children
  }

  const children = await walk(root, '', 0)
  return { name: path.basename(root), path: '', type: 'dir', children, truncated }
}

export type TextFile = { path: string; content: string; size: number; modified: number }

export async function readTextFile(root: string, rel: string): Promise<TextFile> {
  if (!rel || !rel.trim()) throw new WorkspaceError('A file path is required.', 400)
  const abs = resolveInWorkspace(root, rel)
  let info
  try {
    info = await stat(abs)
  } catch {
    throw new WorkspaceError(`Cannot find file '${rel}'.`, 404)
  }
  if (info.isDirectory()) throw new WorkspaceError(`'${rel}' is a folder, not a file.`, 400)
  if (!info.isFile()) throw new WorkspaceError(`'${rel}' is not a regular file.`, 400)
  if (info.size > MAX_EDITOR_BYTES) {
    throw new WorkspaceError('This file is too large for the editor (limit 1.5 MB).', 413)
  }
  const buffer = await readFile(abs)
  if (buffer.includes(0)) {
    throw new WorkspaceError('This is a binary file. The editor shows text files only.', 415)
  }
  const cleanRel = relativeFromRoot(root, abs)
  return {
    path: cleanRel,
    content: buffer.toString('utf8'),
    size: info.size,
    modified: info.mtimeMs,
  }
}

export async function writeTextFile(root: string, rel: string, content: string): Promise<{ path: string; size: number }> {
  if (!rel || !rel.trim()) throw new WorkspaceError('A file path is required.', 400)
  if (typeof content !== 'string') throw new WorkspaceError('File content must be text.', 400)
  if (content.length > MAX_WRITE_CHARS) throw new WorkspaceError('This file is too large to save (limit 2.5 MB).', 413)
  const abs = resolveInWorkspace(root, rel)
  if (abs === path.resolve(root)) throw new WorkspaceError('Give a file name, not the workspace folder.', 400)
  if (await pathExists(abs)) {
    const info = await stat(abs)
    if (info.isDirectory()) throw new WorkspaceError(`'${rel}' is a folder. Choose a file name.`, 409)
  }
  await mkdir(path.dirname(abs), { recursive: true })
  await writeFile(abs, content, 'utf8')
  return { path: relativeFromRoot(root, abs), size: Buffer.byteLength(content, 'utf8') }
}

export async function makeDirectory(root: string, rel: string): Promise<{ path: string }> {
  if (!rel || !rel.trim()) throw new WorkspaceError('A folder path is required.', 400)
  const abs = resolveInWorkspace(root, rel)
  if (await pathExists(abs)) {
    const info = await stat(abs)
    if (info.isFile()) throw new WorkspaceError(`A file named '${rel}' already exists.`, 409)
    return { path: relativeFromRoot(root, abs) }
  }
  await mkdir(abs, { recursive: true })
  return { path: relativeFromRoot(root, abs) }
}

export async function renameEntry(root: string, rel: string, newName: string): Promise<{ path: string }> {
  if (!rel || !rel.trim()) throw new WorkspaceError('A path is required.', 400)
  const name = String(newName ?? '').trim()
  if (!name || name === '.' || name === '..') throw new WorkspaceError('Give a valid new name.', 400)
  if (/[\\/]/.test(name) || name.includes('\0')) {
    throw new WorkspaceError('The new name cannot contain / or \\.', 400)
  }
  const abs = resolveInWorkspace(root, rel)
  if (abs === path.resolve(root)) throw new WorkspaceError('The workspace folder cannot be renamed.', 403)
  const target = path.join(path.dirname(abs), name)
  if (!isInside(root, target)) throw new WorkspaceError('That path is outside the workspace.', 403)
  if (await pathExists(target)) throw new WorkspaceError(`An item named '${name}' already exists here.`, 409)
  await rename(abs, target)
  return { path: relativeFromRoot(root, target) }
}

export async function removeEntry(root: string, rel: string): Promise<void> {
  if (!rel || !rel.trim()) throw new WorkspaceError('A path is required.', 400)
  const abs = resolveInWorkspace(root, rel)
  if (abs === path.resolve(root)) throw new WorkspaceError('The workspace folder cannot be deleted.', 403)
  if (!(await pathExists(abs))) throw new WorkspaceError(`Cannot find '${rel}'.`, 404)
  await rm(abs, { recursive: true, force: false })
}

// ---------------------------------------------------------------------------
// Real PowerShell detection
// ---------------------------------------------------------------------------

export function detectPowerShell(projectRoot: string): ShellInfo {
  const candidates: string[] = []
  if (process.env.PSWEB_PWSH) candidates.push(process.env.PSWEB_PWSH)
  if (process.platform === 'win32') {
    candidates.push('pwsh.exe', 'powershell.exe')
    const programFiles = process.env.ProgramFiles ?? 'C:\\Program Files'
    const systemRoot = process.env.SystemRoot ?? 'C:\\Windows'
    candidates.push(
      path.join(programFiles, 'PowerShell', '7', 'pwsh.exe'),
      path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    )
  } else {
    candidates.push(
      path.join(projectRoot, 'tools', 'pwsh', 'pwsh'),
      'pwsh',
      path.join('/opt/microsoft/powershell/7/pwsh'),
      path.join('/usr/local/bin/pwsh'),
      '/snap/bin/pwsh',
    )
  }

  const seen = new Set<string>()
  for (const candidate of candidates) {
    let abs = candidate
    if (!path.isAbsolute(candidate)) {
      const found = Bun.which(candidate)
      if (!found) continue
      abs = found
    }
    if (seen.has(abs)) continue
    seen.add(abs)
    if (!existsSync(abs)) continue
    const probe = spawnSync(
      abs,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.ToString()'],
      { encoding: 'utf8', timeout: 8000 },
    )
    if (probe.error) continue
    const lines = String(probe.stdout ?? '').trim().split(/\r?\n/)
    const rawVersion = (lines[lines.length - 1] ?? '').trim()
    const version = /^\d+\.\d+/.test(rawVersion) ? rawVersion : ''
    const name = !version
      ? 'PowerShell'
      : version.startsWith('5.')
        ? `Windows PowerShell ${version}`
        : `PowerShell ${version}`
    return { available: true, path: abs, version: version || 'unknown', name }
  }
  return { available: false, path: null, version: '', name: 'PowerShell (not installed)' }
}

function whichAny(...names: string[]): string | null {
  for (const name of names) {
    const found = Bun.which(name)
    if (found) return found
  }
  return null
}

export function findBun(): string | null {
  const found = Bun.which('bun')
  if (found) return found
  const base = path.basename(process.execPath).toLowerCase()
  return base.startsWith('bun') ? process.execPath : null
}

export function detectRuntimes(_projectRoot: string, shell: ShellInfo): RuntimeInfo[] {
  const bun = findBun()
  const node = whichAny('node')
  const python = whichAny('python3', 'python')
  const gcc = whichAny('gcc')
  const gpp = whichAny('g++')
  const bash = whichAny('bash', 'sh')
  const perl = whichAny('perl')
  const go = whichAny('go')
  const rustc = whichAny('rustc')
  const java = whichAny('java')
  const ruby = whichAny('ruby')
  const php = whichAny('php')
  const lua = whichAny('lua', 'luajit')
  const rscript = whichAny('Rscript')
  return [
    { id: 'powershell', name: shell.name, available: shell.available, path: shell.path, note: 'Real PowerShell commands and .ps1 files' },
    { id: 'bun', name: 'JavaScript / TypeScript (Bun)', available: Boolean(bun), path: bun, note: '.js, .mjs, .cjs, .jsx, .ts, .tsx' },
    { id: 'node', name: 'Node.js', available: Boolean(node), path: node, note: 'Also available inside PowerShell' },
    { id: 'python', name: 'Python', available: Boolean(python), path: python, note: '.py' },
    { id: 'gcc', name: 'C (gcc)', available: Boolean(gcc), path: gcc, note: '.c' },
    { id: 'gpp', name: 'C++ (g++)', available: Boolean(gpp), path: gpp, note: '.cpp, .cc, .cxx' },
    { id: 'bash', name: 'Bash', available: Boolean(bash), path: bash, note: '.sh' },
    { id: 'perl', name: 'Perl', available: Boolean(perl), path: perl, note: '.pl' },
    { id: 'go', name: 'Go', available: Boolean(go), path: go, note: '.go' },
    { id: 'rust', name: 'Rust', available: Boolean(rustc), path: rustc, note: '.rs' },
    { id: 'java', name: 'Java', available: Boolean(java), path: java, note: '.java' },
    { id: 'ruby', name: 'Ruby', available: Boolean(ruby), path: ruby, note: '.rb' },
    { id: 'php', name: 'PHP', available: Boolean(php), path: php, note: '.php' },
    { id: 'lua', name: 'Lua', available: Boolean(lua), path: lua, note: '.lua' },
    { id: 'r', name: 'R', available: Boolean(rscript), path: rscript, note: '.R' },
  ]
}

// ---------------------------------------------------------------------------
// Run a real code file
// ---------------------------------------------------------------------------

type ProcessResult = {
  exitCode: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  error?: string
}

function runProcess(bin: string, args: string[], cwd: string, timeoutMs = RUN_TIMEOUT_MS): Promise<ProcessResult> {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(bin, args, {
        cwd,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', TERM: 'dumb' },
      })
    } catch (error) {
      resolve({ exitCode: null, stdout: '', stderr: '', timedOut: false, error: error instanceof Error ? error.message : String(error) })
      return
    }

    let stdout = ''
    let stderr = ''
    let truncated = false
    let timedOut = false
    let finished = false

    const finish = (result: ProcessResult) => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      resolve(result)
    }

    const capture = (current: string, chunk: string): string => {
      if (current.length >= MAX_OUTPUT_CHARS) {
        truncated = true
        return current
      }
      const next = current + chunk
      if (next.length > MAX_OUTPUT_CHARS) {
        truncated = true
        return next.slice(0, MAX_OUTPUT_CHARS)
      }
      return next
    }

    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => { stdout = capture(stdout, chunk) })
    child.stderr?.on('data', (chunk: string) => { stderr = capture(stderr, chunk) })

    const timer = setTimeout(() => {
      timedOut = true
      try {
        child.kill('SIGKILL')
      } catch {
        // The process may have exited already.
      }
    }, timeoutMs)

    child.on('error', (error) => {
      finish({ exitCode: null, stdout, stderr, timedOut, error: error.message })
    })
    child.on('close', (code) => {
      finish({
        exitCode: code,
        stdout: truncated ? `${stdout}\n... output was cut after ${MAX_OUTPUT_CHARS} characters.` : stdout,
        stderr: truncated ? `${stderr}\n... output was cut after ${MAX_OUTPUT_CHARS} characters.` : stderr,
        timedOut,
      })
    })
  })
}

function toOutputLines(result: ProcessResult): OutputLine[] {
  const lines: OutputLine[] = []
  const push = (text: string, stream: 'stdout' | 'stderr' | 'info') => {
    if (!text) return
    for (const line of text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')) {
      if (lines.length >= MAX_OUTPUT_LINES) {
        lines.push({ text: `... output was cut after ${MAX_OUTPUT_LINES} lines.`, stream: 'info' })
        return
      }
      lines.push({ text: line, stream })
    }
  }
  if (result.error) push(`Could not start the program: ${result.error}`, 'stderr')
  push(result.stdout, 'stdout')
  push(result.stderr.replace(/\s+$/, ''), 'stderr')
  if (result.timedOut) push(`The program was stopped after ${RUN_TIMEOUT_MS / 1000} seconds.`, 'info')
  if (lines.length && lines[lines.length - 1].text === '') lines.pop()
  return lines
}

type RunnerPlan = {
  label: string
  bin: string
  args: string[]
  cwd: string
  compileBin?: string
  compileArgs?: string[]
  exe?: string
  cleanup?: string
}

const SUPPORTED_RUN = 'JavaScript/TypeScript (.js, .ts), Python (.py), PowerShell (.ps1), Bash (.sh), C (.c), C++ (.cpp), Perl (.pl), Go (.go), Rust (.rs), Java (.java), Ruby (.rb), PHP (.php), Lua (.lua), R (.R)'

function planRunner(absFile: string, ext: string, shell: ShellInfo): RunnerPlan {
  const cwd = path.dirname(absFile)
  const tmpName = `psweb-run-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${process.platform === 'win32' ? '.exe' : ''}`
  const tmpExe = path.join(os.tmpdir(), tmpName)

  const need = (label: string, ...bins: string[]): string => {
    const found = whichAny(...bins)
    if (!found) {
      throw new WorkspaceError(
        `${label} is not installed on this machine. You can still run JavaScript, TypeScript, Python, PowerShell, C or C++ here. Ask the AI helper to write the program in an installed language.`,
        400,
      )
    }
    return found
  }

  switch (ext) {
    case 'js':
    case 'mjs':
    case 'cjs':
    case 'jsx': {
      const bun = findBun()
      if (bun) return { label: 'Bun (JavaScript)', bin: bun, args: [absFile], cwd }
      const node = need('Node.js', 'node')
      return { label: 'Node.js', bin: node, args: [absFile], cwd }
    }
    case 'ts':
    case 'tsx': {
      const bun = findBun()
      if (!bun) throw new WorkspaceError('TypeScript needs Bun or TypeScript (tsc) on this machine. Bun was not found.', 400)
      return { label: 'Bun (TypeScript)', bin: bun, args: [absFile], cwd }
    }
    case 'py': {
      const python = need('Python 3', 'python3', 'python')
      return { label: 'Python 3', bin: python, args: ['-u', absFile], cwd }
    }
    case 'ps1': {
      if (!shell.available || !shell.path) {
        throw new WorkspaceError('PowerShell is not installed. Run PowerShell 7 setup first.', 400)
      }
      return { label: shell.name, bin: shell.path, args: ['-NoLogo', '-NoProfile', '-File', absFile], cwd }
    }
    case 'sh':
    case 'bash': {
      const bash = need('Bash', 'bash', 'sh')
      return { label: 'Bash', bin: bash, args: [absFile], cwd }
    }
    case 'pl': {
      const perl = need('Perl', 'perl')
      return { label: 'Perl', bin: perl, args: [absFile], cwd }
    }
    case 'rb': {
      const ruby = need('Ruby', 'ruby')
      return { label: 'Ruby', bin: ruby, args: [absFile], cwd }
    }
    case 'php': {
      const php = need('PHP', 'php')
      return { label: 'PHP', bin: php, args: [absFile], cwd }
    }
    case 'lua': {
      const lua = need('Lua', 'lua', 'luajit')
      return { label: 'Lua', bin: lua, args: [absFile], cwd }
    }
    case 'go': {
      const go = need('Go', 'go')
      return { label: 'Go', bin: go, args: ['run', absFile], cwd }
    }
    case 'java': {
      const java = need('Java', 'java')
      return { label: 'Java', bin: java, args: [absFile], cwd }
    }
    case 'r': {
      const rscript = need('R', 'Rscript')
      return { label: 'R', bin: rscript, args: [absFile], cwd }
    }
    case 'c': {
      const gcc = need('GCC (C compiler)', 'gcc', 'cc')
      return {
        label: 'C (gcc)',
        bin: tmpExe,
        args: [],
        cwd,
        compileBin: gcc,
        compileArgs: ['-O0', '-o', tmpExe, absFile, '-lm'],
        exe: tmpExe,
        cleanup: tmpExe,
      }
    }
    case 'cc':
    case 'cpp':
    case 'cxx': {
      const gpp = need('G++ (C++ compiler)', 'g++', 'c++')
      return {
        label: 'C++ (g++)',
        bin: tmpExe,
        args: [],
        cwd,
        compileBin: gpp,
        compileArgs: ['-std=c++17', '-O0', '-o', tmpExe, absFile],
        exe: tmpExe,
        cleanup: tmpExe,
      }
    }
    case 'rs': {
      const rustc = need('Rust (rustc)', 'rustc')
      return {
        label: 'Rust (rustc)',
        bin: tmpExe,
        args: [],
        cwd,
        compileBin: rustc,
        compileArgs: ['-o', tmpExe, absFile],
        exe: tmpExe,
        cleanup: tmpExe,
      }
    }
    case 'html':
    case 'htm':
      throw new WorkspaceError('This file is a web page. Use Preview to open it in the preview pane.', 400)
    case 'css':
    case 'scss':
    case 'md':
    case 'markdown':
    case 'json':
    case 'txt':
    case 'yml':
    case 'yaml':
    case 'xml':
    case 'svg':
      throw new WorkspaceError(`'.${ext}' is not a program. Use Preview for HTML pages, or run a code file from the terminal.`, 400)
    default:
      throw new WorkspaceError(
        `Cannot run '.${ext || 'none'}' files yet. Supported types: ${SUPPORTED_RUN}.`,
        400,
      )
  }
}

export async function runCodeFile(root: string, rel: string, shell: ShellInfo): Promise<RunResult> {
  if (!rel || !rel.trim()) throw new WorkspaceError('A file path is required.', 400)
  const abs = resolveInWorkspace(root, rel)
  const info = await stat(abs).catch(() => null)
  if (!info) throw new WorkspaceError(`Cannot find file '${rel}'.`, 404)
  if (!info.isFile()) throw new WorkspaceError(`'${rel}' is not a file.`, 400)

  const ext = extensionOf(abs)
  const plan = planRunner(abs, ext, shell)
  const started = Date.now()
  const output: OutputLine[] = []
  let timedOut = false
  let exitCode: number | null = 0

  try {
    if (plan.compileBin) {
      const compile = await runProcess(plan.compileBin, plan.compileArgs ?? [], plan.cwd)
      output.push(...toOutputLines(compile))
      if (compile.error || compile.timedOut || compile.exitCode !== 0) {
        return {
          ok: false,
          exitCode: compile.exitCode,
          runner: plan.label,
          output,
          durationMs: Date.now() - started,
          timedOut: compile.timedOut,
        }
      }
    }
    const run = await runProcess(plan.bin, plan.args, plan.cwd)
    output.push(...toOutputLines(run))
    exitCode = run.exitCode
    timedOut = run.timedOut
  } catch (error) {
    output.push({ text: error instanceof Error ? error.message : String(error), stream: 'stderr' })
    exitCode = null
  } finally {
    if (plan.cleanup) {
      await rm(plan.cleanup, { force: true }).catch(() => undefined)
    }
  }

  return {
    ok: exitCode === 0 && !timedOut,
    exitCode,
    runner: plan.label,
    output,
    durationMs: Date.now() - started,
    timedOut,
  }
}
