#!/usr/bin/env bun
import { parseArgs } from 'node:util'

try {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      name: { type: 'string', short: 'n' },
      help: { type: 'boolean', short: 'h' },
    },
    strict: true,
    allowPositionals: false,
  })

  if (values.help) {
    console.log(`Usage: hello-world [options]

Options:
  -n, --name <name>  Who to greet (default: world)
  -h, --help         Show this help

Examples:
  bun run start
  bun run start --name Freebuff`)
  } else {
    console.log(`Hello, ${values.name?.trim() || 'world'}!`)
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  console.error('Run with --help to see usage.')
  process.exitCode = 1
}
