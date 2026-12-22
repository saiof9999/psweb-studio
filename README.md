# PSWeb — real PowerShell coding studio with an AI builder

PSWeb is a coding tool that runs in your browser on a small Bun server. It has
a **real PowerShell terminal**, a **real workspace folder**, a code editor with
**live syntax checks and auto-correct**, an **isolated preview**, **real code
runners** for many languages, and a **supportive AI helper** that can create
real files and build apps with you.

## What it does

### Real PowerShell terminal

- Runs real PowerShell in a long-lived session on the server. It is not a
  simulator. Cmdlets, aliases, pipelines, variables, functions, `$LASTEXITCODE`
  and folders are real and stay between commands.
- Commands use real files in `workspace/` and real programs installed on this
  machine (`node`, `python3`, `bun`, `gcc`, `git`, ...).
- Errors appear in red. `-ErrorAction SilentlyContinue` is honored. Native exit
  codes pass through. A command is stopped after 45 seconds.
- `help` lists PowerShell tips and PSWeb shortcuts:

  | Command | What it does |
  | --- | --- |
  | `open <file>` / `edit <file>` | Open a real file in the editor |
  | `run <file>` / `preview <file>` | Preview HTML or run a code file |
  | `ai <question>` | Ask the AI helper |
  | `cls` / `clear` | Clear the terminal |
  | `help` | Show help |

- Tab completes commands and real file names. Up/Down shows old commands.
- `cd` changes the folder for later commands. The prompt shows `~` for the
  workspace root, `~/sub` for a folder inside it, or the real path outside it.
- `exit` ends the PowerShell process. The next command starts a fresh session.

### Real workspace, Explorer and editor

- Everything in the Explorer is a real file in `workspace/` (change it with
  `PSWEB_WORKSPACE`). The starter files are `hello-world/` (HTML, CSS, JS),
  `hello.js`, `hello.py` and `README.md`.
- Make, open, rename and delete files and folders from the Explorer.
- Editor: tabs, line numbers, syntax colors, auto-save, auto-indent, bracket
  and quote auto-closing, Ctrl+S saves, Ctrl+Enter runs. Open tabs, the active
  file, the preview and the PowerShell folder are restored after a page reload.

### Auto-correct in code

- **Live checks while you type** (shown in the bar above the editor):
  - JavaScript / TypeScript: Bun's transpiler
  - JSON: `JSON.parse`
  - Python: Python's `ast` parser
  - PowerShell: the real PowerShell language parser
  - CSS, shell, C/C++, Go, Rust, Java, Ruby, PHP, Lua, R: bracket and string checks
- **Auto-fix** (button or Ctrl+Shift+F) applies safe fixes only:
  - removes trailing spaces and non-breaking spaces
  - tidies the final newline
  - fixes common JavaScript typos (`retrun`, `consle`, `lenght`, ...)
  - adds missing closing brackets at the end
  - removes trailing commas from JSON when that makes the file valid
  - adds missing `:` after Python block headers
- **Brackets and quotes** close as you type. Smart Enter keeps the indent and
  opens a block for `{`, `[`, `(` and Python `:`.
- **Fix with AI** sends the problems to the AI helper, which returns a full
  corrected file. It needs AI setup.

### Run real code

Select **Run** (or Ctrl+Enter) to preview HTML or run a code file. Output and
the exit code go to the terminal. Runs stop after 30 seconds.

| File type | How it runs |
| --- | --- |
| `.html`, `.htm` | Preview pane on an isolated origin (see below) |
| `.js`, `.mjs`, `.cjs`, `.jsx` | Bun (or Node.js if Bun is missing) |
| `.ts`, `.tsx`, `.mts`, `.cts` | Bun |
| `.py` | Python 3 |
| `.ps1` | Real PowerShell |
| `.sh`, `.bash` | Bash |
| `.c`, `.cpp`, `.cc` | gcc / g++ (compiled, then run) |
| `.rs`, `.go`, `.java`, `.rb`, `.php`, `.lua`, `.r`, `.pl` | Matching runtime, when installed |

A language works when its runtime is installed on this machine. Missing
runtimes get a clear message with the installed options.

### Isolated preview

Previewed code never runs on the PSWeb app origin. It cannot read the app's
storage, the AI key, the request token, or the DOM of the editor. It also
cannot call the guarded shell, file or AI APIs. There are two preview modes:

- **`origin` mode** (default for local runs): a second small server runs on
  `PREVIEW_PORT` (default `PORT + 1`). The iframe loads
  `http://<host>:<PREVIEW_PORT>/...`. This is a different origin with normal
  browser localStorage, cookies, modules and `fetch`. Set `PREVIEW_ORIGIN` to
  its public URL when a reverse proxy fronts it (for example
  `https://preview.example.com`). The preview server serves only plain web
  files (HTML, CSS, JS, JSON, images, fonts, media, WASM) and no API.
- **`sandbox` mode** (`PREVIEW_MODE=sandbox`): works on a **single port**,
  which fits the Freebuff cloud preview and most container hosts. The iframe
  has `sandbox="allow-scripts allow-forms allow-modals allow-popups allow-downloads"`
  (no `allow-same-origin`), so its origin is the unique opaque value
  `null`. The guarded `/api/preview/bundle` route builds one self-contained
  copy of the HTML with local CSS, JS and images inlined. A small script
  gives the opaque frame a private `localStorage`/`sessionStorage`. The app
  saves that private store per preview file, so it survives closing and
  reopening the preview and page reloads. Local files referenced at run time
  (`fetch('data.json')`, images added by scripts, module imports) use `/ws/`
  with CORS. In sandbox mode, cookies, IndexedDB, service workers and
  top-level navigation to other local pages are not available to previews.

In both modes hidden files (`.env`, `.git`, ...) and non-web files (`hello.py`,
`.ps1`, ...) are never served to the preview. The app's `/ws/` route returns
404 in `origin` mode. The preview origin has no API routes and no CORS headers
on `/api/*`.

### Supportive AI helper

- Right-side chat panel with suggestions: **Build a todo app**,
  **Build a calculator**, **Explain this file**, **Fix my code**.
- PSWeb sends the AI: the workspace file list, open tabs, the active file,
  editor problems, recent terminal output, and any files named in your message.
- **Build workflow**: the AI answers with JSON that has a short `reply`,
  complete `files`, and optional `commands`.
  - With **Auto-apply file changes** on, PSWeb saves those files to the real
    workspace at once.
  - With it off, you see the files and choose **Apply changes** or **Discard**.
  - Each file has an **Open** button. HTML results have **Open preview**.
    Suggested commands have a **Run** button.
- Chat messages, settings and files stay after a page reload.
- Providers: **OpenAI**, **OpenRouter**, **Anthropic (Claude)**,
  **Google Gemini**, **Groq**, **Ollama (local models)** and **Custom
  (OpenAI-compatible)**.
- To turn it on, select **AI settings** in the panel, choose a provider, check
  the model name, and paste your API key. Use **Test connection** to check the
  key and model with one small request before you build anything. Then select
  **Save settings**.
- You can also set a server key and restart PSWeb:

  | Provider | Environment variable |
  | --- | --- |
  | OpenAI | `OPENAI_API_KEY` |
  | OpenRouter | `OPENROUTER_API_KEY` |
  | Anthropic | `ANTHROPIC_API_KEY` |
  | Google Gemini | `GOOGLE_API_KEY` or `GEMINI_API_KEY` |
  | Groq | `GROQ_API_KEY` |
  | Custom | `CUSTOM_AI_API_KEY` (optional) |
  | Ollama | No key; start Ollama locally |

- **Key safety**: a key typed in AI settings is kept only in this browser tab's
  `sessionStorage` (`psweb.ai-key.v2`), not in `localStorage`. Closing the tab
  forgets it. Keys are sent to your provider through the PSWeb server and are
  never written to disk or logs. Server environment keys are the safest option
  for shared machines. Previews cannot read either kind of key.
- AI answers can be wrong. Read the changes before you run them. The helper
  needs internet access unless you use Ollama or a local custom server.

## Protection and access control

Real PowerShell can change anything the server account can reach, so PSWeb
guards its APIs:

- **Local by default**: PSWeb binds to `127.0.0.1` unless `HOST` is set. Other
  machines cannot connect.
- **Access key for public use**: PSWeb refuses to start when `HOST` is not a
  loopback address and `PSWEB_ACCESS_KEY` is missing or shorter than 12
  characters. With a key set, the page shows a lock screen. The key is stored
  in that tab's `sessionStorage` and sent as `X-PSWeb-Key` on every API call.
- **Page request token**: every page load gets a random 32-byte token injected
  into the HTML (`meta[name="psweb-token"]`, never logged). Every `/api/*`
  request except `GET /api/health` must send it as `X-PSWeb-Token`. Other web
  pages cannot read the token because the app page is same-origin protected.
- **Origin checks**: API requests with `Origin: null` (sandboxed previews),
  other origins, other ports, or `Sec-Fetch-Site` values other than
  `same-origin`/`none` are refused with 403. A same-origin browser request is
  accepted even when a reverse proxy rewrites the `Host` header. `OPTIONS`
  requests get 403 and no CORS headers are ever sent.
- **No framing of the app**: app responses send `X-Frame-Options: DENY` and
  `Content-Security-Policy: frame-ancestors 'none'`, so another site cannot
  clickjack the terminal. Preview responses are intentionally embeddable.
- **Not public**: `/api/health` returns only `{ok, version}`. The shell, file,
  AI and preview bundle routes all need the request token and, when set, the
  access key.
- Set `PSWEB_DEBUG=1` to log refused request metadata (never tokens or keys)
  while debugging a proxy setup.

## Setup

You need [Bun](https://bun.sh) and PowerShell. Python, Node, gcc and other
runtimes are optional for running files in those languages.

```sh
bun install
bun run setup:pwsh   # Linux only: downloads PowerShell 7.7.1 into tools/pwsh
bun run start        # http://localhost:3000 (app) + http://localhost:3001 (preview)
```

- **Linux**: `bun run setup:pwsh` downloads PowerShell 7.7.1 into `tools/pwsh`.
  PSWeb also finds `pwsh` on `PATH`, in `/opt/microsoft/powershell/7/`, or at
  `PSWEB_PWSH`.
- **Windows**: PSWeb finds PowerShell 7 (`pwsh.exe`) or the built-in Windows
  PowerShell (`powershell.exe`). Install PowerShell 7 from Microsoft for best
  results.
- **macOS**: `brew install --cask powershell`.

Environment variables:

| Name | Use |
| --- | --- |
| `HOST` | Listen address (default `127.0.0.1`; use `0.0.0.0` for containers or a public server) |
| `PORT` | Web server port (default `3000`) |
| `PSWEB_ACCESS_KEY` | Lock screen key; required and at least 12 characters when `HOST` is not loopback |
| `PREVIEW_MODE` | `origin` (default, second port) or `sandbox` (single port, opaque iframe) |
| `PREVIEW_PORT` | Preview server port for `origin` mode (default `PORT + 1`) |
| `PREVIEW_HOST` | Preview server bind address for `origin` mode (default `HOST`) |
| `PREVIEW_ORIGIN` | Public URL of the preview origin for `origin` mode, e.g. `https://preview.example.com` |
| `PSWEB_WORKSPACE` | Real folder for the Explorer and files (default `workspace/`) |
| `PSWEB_PWSH` | Full path to a PowerShell program |
| `PSWEB_DEBUG` | Set to `1` to log metadata of refused API requests |
| `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, ... | AI server keys, as listed above |

## Try it in the terminal

```powershell
help
Get-ChildItem
$name = "Ada"; Write-Output "Hello $name"
Get-Process | Select-Object -First 3
mkdir demo; "hello" | Set-Content demo\note.txt; Get-Content demo\note.txt
run hello.py
run hello.js
run hello-world/index.html
ai Build a small notes app with a nice style
```

In the editor, try `hello.js`, add a mistake such as `retrun 1`, and select
**Auto-fix**. Or open `hello-world/index.html` and select **Run**.

## Deploy with Docker

The repository includes a `Dockerfile` for a single-port container. It uses
Ubuntu 24.04, Bun 1.3, PowerShell 7.7.1, Python 3, gcc/g++ and Perl. The image
runs as a non-root user (`psweb`) and keeps the workspace in `/data/workspace`.
It uses `PREVIEW_MODE=sandbox`, so only port 3000 is needed.

```sh
docker build -t psweb .
docker run -d --name psweb \
  -p 3000:3000 \
  -e PSWEB_ACCESS_KEY='replace-with-a-long-random-passphrase' \
  -v psweb-workspace:/data/workspace \
  psweb
```

- Docker does **not** set a default access key. Pass your own long random
  value. The container binds `HOST=0.0.0.0`; without `PSWEB_ACCESS_KEY` PSWeb
  refuses to start, as designed.
- Mount `/data/workspace` to keep files, or set `PSWEB_WORKSPACE` to another
  mounted path. A host bind mount may need write permission for UID `10001`.
- For AI, pass one provider key, for example
  `-e OPENAI_API_KEY=...` (the key stays on the server).
- Serve the container over HTTPS with your host or reverse proxy. If your proxy
  rewrites the `Host` header, same-origin requests still pass because the app
  uses `Sec-Fetch-Site`. If a proxy strips that header too, set
  `X-Forwarded-Host` and `X-Forwarded-Proto` in the proxy.
- Want native preview localStorage and modules? Build/run in `origin` mode on a
  host that exposes two ports or two hostnames: set `PREVIEW_MODE=origin`,
  publish `PREVIEW_PORT` (default 3001), and set `PREVIEW_ORIGIN` to the public
  preview URL. Keep the app and preview on different origins.
- Static-only hosts and Cloudflare Workers/Sites cannot run a Bun server, child
  PowerShell processes, or a persistent workspace, so PSWeb needs a container or
  VM host.

### Deploy on Render (free)

`render.yaml` is included as a Render Blueprint. It uses the `Dockerfile`, the
free compute plan (0.5 GB RAM, 0.1 CPU), the Frankfurt region, a health check
on `/api/health`, and sandbox preview mode. Render sets `PORT`; the server
reads it. Render needs the code in a GitHub, GitLab or Bitbucket repository.

1. Push this folder to a Git repository on GitHub, GitLab or Bitbucket.
   This project's public repository is
   [github.com/saiof9999/psweb-studio](https://github.com/saiof9999/psweb-studio).
2. In the Render Dashboard, select **New > Blueprint** and connect that
   repository. Render reads `render.yaml`.
3. When Render asks for `GEMINI_API_KEY`, paste your Google Gemini key.
   Render generates a random `PSWEB_ACCESS_KEY` for you.
4. When the deploy finishes, open `https://psweb-studio-6f61.onrender.com`
   (or the URL Render shows if the name was changed). Copy `PSWEB_ACCESS_KEY`
   from the service's **Environment** page and use it to unlock PSWeb.

Free limits:

- The service sleeps after 15 minutes without traffic and wakes in about a
  minute on the next request.
- Free services cannot have a persistent disk. Files in `/data/workspace` are
  lost when the service redeploys, restarts, or sleeps. Keep copies of
  important files in a Git repository or another place.
- 750 free instance hours per month, shared by free services in the
  workspace.

Without a Blueprint, create a **Web Service** from the repository with
**Language: Docker**, plan **Free**, health check path `/api/health`, and the
environment variables `HOST=0.0.0.0`, `PREVIEW_MODE=sandbox`,
`PSWEB_WORKSPACE=/data/workspace`, `PSWEB_ACCESS_KEY` (a long random value)
and `GEMINI_API_KEY` (or another provider key). Do not add a persistent disk;
free services do not support it.

### Deploy on Fly.io

`fly.toml` is included. It uses the `Dockerfile`, forces HTTPS, mounts a
persistent volume at `/data/workspace`, and runs the single-port sandbox
preview on port 3000.

```sh
flyctl apps create <your-unique-app-name>
# Set app = "<your-unique-app-name>" in fly.toml if you choose another name.
flyctl volumes create psweb_data --region fra --size 1 --app <your-unique-app-name>
flyctl secrets set PSWEB_ACCESS_KEY='<long-random-passphrase>' GOOGLE_API_KEY='<your-key>' --app <your-unique-app-name>
flyctl deploy --app <your-unique-app-name>
```

Open `https://<your-unique-app-name>.fly.dev` and unlock with your
`PSWEB_ACCESS_KEY`. Fly.io rewrites the `Host` header, and PSWeb accepts those
requests through `Sec-Fetch-Site`, so no extra proxy setting is needed. Keep
`min_machines_running = 0` to save money; the first request after a pause wakes
the machine.

## Safety and limits

- **Real shell**: PowerShell runs under the server account and can read, change
  or delete files anywhere that account can. Be careful with `Remove-Item` and
  with `cd` outside the workspace. File Explorer actions and the file API stay
  inside `workspace/`; path traversal and outside symlinks are rejected.
- **Preview isolation**: previews never share the app origin. In `origin` mode
  the preview has its own port/origin. In `sandbox` mode the frame has an opaque
  origin and cannot reach the parent DOM, app storage, cookies or API. Sandbox
  mode inlines local CSS, JS and images for reliability; browsers may still log
  sandbox messages to the console.
- **Sessions**: each browser tab has its own PowerShell session. At most 8
  sessions run at once. A server restart ends them; open tabs and folders come
  back on the next command.
- **OS differences**: real PowerShell on Linux does not have Windows-only
  cmdlets or programs such as `winget`, and Windows paths like `C:\Temp` do not
  exist there. Use the real paths of this machine.
- **Access key**: the lock screen protects the APIs, but it is only as strong as
  your `PSWEB_ACCESS_KEY`. Use a long random passphrase and HTTPS. Anyone with
  the key can run PowerShell on the server.

## Check and build

```sh
bun run typecheck
bun test
bun run build
PORT=3100 bun dist/server.js
```

`tests/` covers real workspace paths and files, code runners, the persistent
PowerShell session (variables, errors, exit codes, timeouts), syntax checks,
AI provider request formats and error handling, auto-fix rules, API access
control, preview isolation in both modes, and startup safety rules.

## Files

- `src/server.ts`: Bun app server, guarded API routes, static page server.
- `src/security.ts`: page token, access key, same-origin checks.
- `src/preview.ts`: isolated preview server, safe file serving, sandbox bundle
  with inlined assets and the private storage shim.
- `src/workspace.ts`: safe workspace paths, file actions, starter files,
  PowerShell detection, code runners.
- `src/pwsh.ts`: long-lived real PowerShell session and pool.
- `src/checks.ts`: syntax checks with Bun, JSON, Python and PowerShell.
- `src/ai.ts`: AI provider proxy (OpenAI-compatible, Anthropic, Gemini).
- `public/index.html`, `public/styles.css`: page, AI panel, lock screen, modal.
- `public/app.js`: Explorer, editor, checks, terminal, preview and AI chat.
- `public/js/highlight.js`: editor syntax colors and language names.
- `public/js/autocorrect.js`: safe auto-fixes and local bracket checks.
- `scripts/install-pwsh.sh`: Linux PowerShell setup for `bun run setup:pwsh`.
- `Dockerfile`, `.dockerignore`: single-port container deployment.
- `render.yaml`: Render Blueprint (free Docker web service).
- `fly.toml`: Fly.io app configuration.
- `workspace/` (created at runtime): your real project files.
- `tools/pwsh/` (optional): local PowerShell 7 download.
