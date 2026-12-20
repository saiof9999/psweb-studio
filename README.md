# Command-line tool

A minimal TypeScript command-line tool running on Bun. It uses Bun and Node's
built-in APIs, with no runtime dependencies, credentials or external services.

## Run it

```sh
bun install
bun run start
bun run start --name Freebuff
bun run start --help
```

`bun run start` prints `Hello, world!`. Edit `src/index.ts` to build your
tool; add options to `parseArgs` and replace the greeting with your logic.
`bun run dev` also runs the CLI once. There is no web server or browser preview:
show the command and its terminal output when demonstrating this template.
Do not start a server or register a website preview for it.

## Check and build

```sh
bun test
bun run typecheck
bun run build
bun dist/index.js --name Freebuff
```

`tests/cli.test.ts` exercises the actual CLI, including help and invalid input.
The build bundles the CLI into `dist/index.js`, which still runs on Bun.

This template is a terminal application. It does not deploy to Freebuff Sites.
