import { expect, test } from 'bun:test'

async function run(...args: string[]) {
  const child = Bun.spawn([process.execPath, 'src/index.ts', ...args], {
    cwd: new URL('..', import.meta.url).pathname,
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { stdout, stderr, code }
}

test('greets the world by default and accepts a name with spaces', async () => {
  expect(await run()).toEqual({
    stdout: 'Hello, world!\n',
    stderr: '',
    code: 0,
  })
  expect(await run('--name', 'Ada Lovelace')).toEqual({
    stdout: 'Hello, Ada Lovelace!\n',
    stderr: '',
    code: 0,
  })
  expect((await run('-n', '  ')).stdout).toBe('Hello, world!\n')
})

test('shows help without greeting', async () => {
  const result = await run('-h')
  expect(result.code).toBe(0)
  expect(result.stdout).toContain('Usage: hello-world')
  expect(result.stdout).not.toContain('Hello, world!')
})

test('invalid options and missing values fail with a useful message', async () => {
  for (const args of [['--unknown'], ['--name']]) {
    const result = await run(...args)
    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('--help')
  }
})
