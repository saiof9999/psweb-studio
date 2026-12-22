import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  WorkspaceError,
  buildTree,
  detectPowerShell,
  ensureWorkspace,
  findBun,
  makeDirectory,
  readTextFile,
  relativeIfInside,
  removeEntry,
  renameEntry,
  resolveInWorkspace,
  runCodeFile,
  writeTextFile,
} from '../src/workspace'

let root = ''
let outside = ''

beforeAll(async () => {
  root = mkdtempSync(path.join(os.tmpdir(), 'psweb-workspace-'))
  outside = mkdtempSync(path.join(os.tmpdir(), 'psweb-outside-'))
  writeFileSync(path.join(outside, 'secret.txt'), 'do not read me')
  await ensureWorkspace(root)
})

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
  rmSync(outside, { recursive: true, force: true })
})

describe('workspace paths', () => {
  test('resolves nested paths inside the workspace', () => {
    expect(resolveInWorkspace(root, 'hello-world/index.html')).toBe(path.join(root, 'hello-world', 'index.html'))
    expect(relativeIfInside(root, path.join(root, 'hello.js'))).toBe('hello.js')
    expect(relativeIfInside(root, path.join(outside, 'secret.txt'))).toBeNull()
  })

  test('rejects paths that escape the workspace', () => {
    expect(() => resolveInWorkspace(root, '../outside.txt')).toThrow(WorkspaceError)
    expect(() => resolveInWorkspace(root, 'a/../../outside.txt')).toThrow(WorkspaceError)
    expect(() => resolveInWorkspace(root, '..\\outside.txt')).toThrow(WorkspaceError)
    expect(() => resolveInWorkspace(root, 'bad\0name')).toThrow(WorkspaceError)
  })

  test('rejects symlinks that point outside the workspace', () => {
    const link = path.join(root, 'escape-link')
    try {
      symlinkSync(outside, link, 'dir')
    } catch {
      return // Symlinks are not always allowed on every platform.
    }
    try {
      expect(() => resolveInWorkspace(root, 'escape-link/secret.txt')).toThrow(WorkspaceError)
    } finally {
      rmSync(link, { recursive: true, force: true })
    }
  })
})

describe('workspace files', () => {
  test('creates the starter files and builds a tree', async () => {
    expect(existsSync(path.join(root, 'hello-world', 'index.html'))).toBe(true)
    expect(existsSync(path.join(root, 'hello.py'))).toBe(true)
    const tree = await buildTree(root)
    const names = tree.children.map((child) => child.name)
    expect(names).toContain('hello-world')
    expect(names).toContain('hello.js')
    expect(tree.children.find((child) => child.name === 'hello-world')?.children?.map((c) => c.name)).toEqual(['app.js', 'index.html', 'styles.css'])
  })

  test('reads and writes text files and makes folders', async () => {
    const result = await writeTextFile(root, 'notes/plan.txt', 'first line\n')
    expect(result.path).toBe('notes/plan.txt')
    const file = await readTextFile(root, 'notes/plan.txt')
    expect(file.content).toBe('first line\n')
    const made = await makeDirectory(root, 'notes/deep/more')
    expect(made.path).toBe('notes/deep/more')
    const again = await makeDirectory(root, 'notes/deep/more')
    expect(again.path).toBe('notes/deep/more')
  })

  test('renames and deletes entries', async () => {
    const renamed = await renameEntry(root, 'notes/plan.txt', 'ideas.txt')
    expect(renamed.path).toBe('notes/ideas.txt')
    expect(existsSync(path.join(root, 'notes', 'plan.txt'))).toBe(false)
    await expect(renameEntry(root, 'notes/ideas.txt', 'deep/idea.txt')).rejects.toThrow(WorkspaceError)
    await removeEntry(root, 'notes')
    expect(existsSync(path.join(root, 'notes'))).toBe(false)
    await expect(removeEntry(root, '')).rejects.toThrow(WorkspaceError)
  })

  test('refuses binary files and missing files with clear errors', async () => {
    writeFileSync(path.join(root, 'picture.bin'), Buffer.from([0, 1, 2, 3]))
    await expect(readTextFile(root, 'picture.bin')).rejects.toThrow(/binary/i)
    await expect(readTextFile(root, 'missing.txt')).rejects.toThrow(/Cannot find/)
  })

  test('skips generated folders in the tree', async () => {
    await makeDirectory(root, 'node_modules/pkg')
    await writeTextFile(root, 'node_modules/pkg/index.js', 'x')
    const tree = await buildTree(root)
    expect(tree.children.map((child) => child.name)).not.toContain('node_modules')
    await removeEntry(root, 'node_modules')
  })
})

describe('running real code', () => {
  test('runs Python files when Python is installed', async () => {
    if (!Bun.which('python3') && !Bun.which('python')) return
    await writeTextFile(root, 'run-me.py', 'print("python says", 2 + 2)\n')
    const result = await runCodeFile(root, 'run-me.py', { available: false, path: null, version: '', name: 'PowerShell' })
    expect(result.ok).toBe(true)
    expect(result.exitCode).toBe(0)
    expect(result.output.map((line) => line.text).join('\n')).toContain('python says 4')
    expect(result.runner).toBe('Python 3')
  })

  test('runs JavaScript files with Bun or Node', async () => {
    if (!findBun() && !Bun.which('node')) return
    await writeTextFile(root, 'run-me.js', 'console.log("js says", 6 * 7)\n')
    const result = await runCodeFile(root, 'run-me.js', { available: false, path: null, version: '', name: 'PowerShell' })
    expect(result.ok).toBe(true)
    expect(result.output.map((line) => line.text).join('\n')).toContain('js says 42')
  })

  test('reports a failing exit code and stderr', async () => {
    if (!Bun.which('python3') && !Bun.which('python')) return
    await writeTextFile(root, 'fail.py', 'import sys\nprint("before")\nprint("bad news", file=sys.stderr)\nsys.exit(3)\n')
    const result = await runCodeFile(root, 'fail.py', { available: false, path: null, version: '', name: 'PowerShell' })
    expect(result.ok).toBe(false)
    expect(result.exitCode).toBe(3)
    expect(result.output.some((line) => line.stream === 'stderr' && line.text.includes('bad news'))).toBe(true)
  })

  test('gives a clear error for unsupported files', async () => {
    await writeTextFile(root, 'readme.txt', 'hello')
    await expect(runCodeFile(root, 'readme.txt', { available: false, path: null, version: '', name: 'PowerShell' })).rejects.toThrow(/not a program/i)
    await expect(runCodeFile(root, 'nope.py', { available: false, path: null, version: '', name: 'PowerShell' })).rejects.toThrow(/Cannot find/)
  })

  test('finds PowerShell in this project', () => {
    const shell = detectPowerShell(process.cwd())
    if (existsSync(path.join(process.cwd(), 'tools', 'pwsh', 'pwsh'))) {
      expect(shell.available).toBe(true)
      expect(shell.version).toMatch(/^\d+\.\d+/)
      expect(readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')).toContain('psweb')
    } else {
      expect(typeof shell.available).toBe('boolean')
    }
  })
})
