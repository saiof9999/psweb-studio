import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PwshSession } from '../src/pwsh'
import { detectPowerShell } from '../src/workspace'

const shell = detectPowerShell(process.cwd())
let dir = ''
let session: PwshSession | null = null

beforeAll(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'psweb-pwsh-'))
  mkdirSync(path.join(dir, 'sub'))
  if (shell.available && shell.path) session = new PwshSession(shell.path, dir)
})

afterAll(() => {
  session?.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('real PowerShell session', () => {
  test.skipIf(!shell.available)('keeps variables and functions between commands', async () => {
    const first = await session!.run('$answer = 21; function Add-Two($n) { $n + 2 }; Write-Output "ready"')
    expect(first.exitCode).toBe(0)
    expect(first.output.map((line) => line.text)).toEqual(['ready'])
    const second = await session!.run('Write-Output ($answer * 2); Write-Output (Add-Two 5)')
    expect(second.output.map((line) => line.text)).toEqual(['42', '7'])
  })

  test.skipIf(!shell.available)('changes folder and reports the real path', async () => {
    const result = await session!.run('Set-Location sub; Write-Output (Get-Location).Path')
    expect(result.exitCode).toBe(0)
    expect(result.output.some((line) => line.text.includes('sub'))).toBe(true)
    expect(result.cwd.endsWith('sub')).toBe(true)
    const back = await session!.run('Set-Location ..')
    expect(back.cwd).toBe(dir)
  })

  test.skipIf(!shell.available)('captures real cmdlet errors as error lines with exit code 1', async () => {
    const result = await session!.run('Get-Item definitely-missing-file')
    expect(result.exitCode).toBe(1)
    const errors = result.output.filter((line) => line.kind === 'error')
    expect(errors.length).toBeGreaterThan(0)
    expect(errors.map((line) => line.text).join('\n')).toContain('Cannot find path')
    const silent = await session!.run('Get-ChildItem definitely-missing -ErrorAction SilentlyContinue; Write-Output "kept"')
    expect(silent.exitCode).toBe(0)
    expect(silent.output.filter((line) => line.kind === 'error')).toHaveLength(0)
    expect(silent.output.map((line) => line.text)).toContain('kept')
  })

  test.skipIf(!shell.available)('handles terminating errors without killing the session', async () => {
    const thrown = await session!.run('throw "boom"')
    expect(thrown.exitCode).toBe(1)
    expect(thrown.output.some((line) => line.kind === 'error' && line.text.includes('boom'))).toBe(true)
    const after = await session!.run('Write-Output "still here"')
    expect(after.exitCode).toBe(0)
    expect(after.output.map((line) => line.text)).toContain('still here')
  })

  test.skipIf(!shell.available)('passes native exit codes through', async () => {
    if (!Bun.which('node')) return
    const result = await session!.run('node -e "console.log(\'native-ok\'); process.exit(3)"')
    expect(result.exitCode).toBe(3)
    expect(result.output.map((line) => line.text).join('\n')).toContain('native-ok')
  })

  test.skipIf(!shell.available)('starts a new process after exit', async () => {
    const first = await session!.run('$x = 7; Write-Output $x')
    expect(first.output.map((line) => line.text)).toContain('7')
    const exited = await session!.run('exit 4')
    expect(exited.exited).toBe(true)
    expect(exited.exitCode).toBe(4)
    const next = await session!.run('Write-Output "new session"')
    expect(next.exited).toBe(false)
    expect(next.output.map((line) => line.text)).toContain('new session')
  })

  test.skipIf(!shell.available)('stops a command that takes too long', async () => {
    const result = await session!.run('Start-Sleep -Seconds 5', 400)
    expect(result.timedOut).toBe(true)
    expect(result.exitCode).toBe(124)
    const after = await session!.run('Write-Output "alive after timeout"')
    expect(after.output.map((line) => line.text)).toContain('alive after timeout')
  })
})
