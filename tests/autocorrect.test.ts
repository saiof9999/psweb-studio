import { describe, expect, test } from 'bun:test'
import { autoFixCode, localDiagnostics, scanBrackets } from '../public/js/autocorrect.js'

describe('autoFixCode', () => {
  test('leaves clean code alone', () => {
    const code = 'const x = 1;\n'
    const result = autoFixCode(code, 'js')
    expect(result.fixes).toEqual([])
    expect(result.code).toBe(code)
  })

  test('removes trailing spaces, non-breaking spaces and tidies the final newline', () => {
    const result = autoFixCode('const\u00a0x = 1;   \n\n\n', 'js')
    expect(result.code).toBe('const x = 1;\n')
    expect(result.fixes.join(' ')).toContain('non-breaking')
    expect(result.fixes.join(' ')).toContain('trailing')
  })

  test('fixes common JavaScript typos', () => {
    const result = autoFixCode('function greet() {\n  retrun consle.log("hi");\n}\n', 'js')
    expect(result.code).toContain('return console.log("hi");')
    expect(result.fixes.length).toBeGreaterThan(0)
  })

  test('adds missing closing brackets at the end', () => {
    const result = autoFixCode('function greet() {\n  if (true) {\n    console.log("hi");\n', 'js')
    expect(result.code.trimEnd().endsWith('}')).toBe(true)
    expect(scanBrackets(result.code, 'js').missing).toEqual([])
    expect(result.fixes.join(' ')).toContain('closing bracket')
  })

  test('ignores brackets inside strings and comments', () => {
    const code = 'const text = "a } bracket";\n// another } comment\nfunction run() {\n'
    const scan = scanBrackets(code, 'js')
    expect(scan.missing).toEqual(['}'])
    const result = autoFixCode(code, 'js')
    expect(scanBrackets(result.code, 'js').missing).toEqual([])
    expect(result.code).toContain('const text = "a } bracket";')
  })

  test('fixes trailing commas in JSON and closes the object', () => {
    const result = autoFixCode('{"name": "Ada", "items": [1, 2,],', 'json')
    expect(() => JSON.parse(result.code)).not.toThrow()
    expect(JSON.parse(result.code)).toEqual({ name: 'Ada', items: [1, 2] })
    expect(result.fixes.join(' ')).toContain('trailing comma')
  })

  test('adds missing Python colons', () => {
    const result = autoFixCode('def greet(name)\n    if name\n        print(name)\n', 'py')
    expect(result.code).toContain('def greet(name):')
    expect(result.code).toContain('if name:')
    expect(result.fixes.join(' ')).toContain('colon')
  })

  test('closes a CSS block', () => {
    const result = autoFixCode('.card {\n  color: red;\n', 'css')
    expect(result.code.trimEnd().endsWith('}')).toBe(true)
    expect(localDiagnostics(result.code, 'css')).toEqual([])
  })
})

describe('localDiagnostics', () => {
  test('reports an unexpected closing bracket in CSS', () => {
    const issues = localDiagnostics('.a {\n  color: red;\n}\n}\n', 'css')
    expect(issues.length).toBe(1)
    expect(issues[0].line).toBe(4)
    expect(issues[0].message).toContain('Unexpected')
  })

  test('leaves server-checked languages to the server', () => {
    expect(localDiagnostics('const a = ;', 'js')).toEqual([])
    expect(localDiagnostics('def broken(', 'py')).toEqual([])
  })
})
