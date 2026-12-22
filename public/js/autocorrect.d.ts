export type LocalDiagnostic = {
  line: number
  column: number
  message: string
  severity: 'error' | 'warning'
  source: string
}

export function scanBrackets(code: string, language: string): {
  errors: LocalDiagnostic[]
  missing: string[]
  missingOpen: Array<{ ch: string; closer: string; line: number; column: number }>
  unclosed: LocalDiagnostic[]
}

export function localDiagnostics(code: string, language: string): LocalDiagnostic[]

export function autoFixCode(code: string, language: string): {
  code: string
  fixes: string[]
}
