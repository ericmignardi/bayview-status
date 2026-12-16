# Phase 0 notes: spike and scaffold

> Drafted with Claude Code at the end of Phase 0 (15 Dec 2026). PLAN.md asks for these notes in my own words, so the self-check questions at the end are there for me to answer before Phase 1.

## What Phase 0 delivered

An empty but working monorepo: it installs, lints, typechecks, tests and runs on Windows (PowerShell) and in CI (Ubuntu). There are no product features yet; every story starts in Phase 1.

| Piece | Where | What it does now |
|---|---|---|
| Workspaces | `package.json` | npm workspaces link `apps/*` and `packages/*` into one `node_modules` |
| Shared contracts | `packages/shared` | Zod schemas: `healthResponseSchema` and `serverEnvSchema` / `parseServerEnv` |
| Domain core | `packages/core` | So far only `LOG_REDACT_PATHS`, the list of fields pino must hide |
| Database package | `packages/db` | Placeholder; Prisma arrives in Phase 1 |
| API | `apps/api` | Fastify, `GET /api/health` |
| Worker | `apps/worker` | Logs `worker started`, stays alive, stops cleanly on Ctrl+C |
| Web | `apps/web` | Vite + React page that calls `/api/health` and shows the result |
| Postgres | `docker-compose.yml` | Postgres 17 on `127.0.0.1:5433`, named volume `db-data` |
| Env setup | `scripts/setup-env.mjs` | Makes `.env` with random `SESSION_SECRET` and `APP_ENCRYPTION_KEY` |
| Spike | `scripts/spike-*.mjs` | Tests whether Windows and Docker can reach the lab |
| CI | `.github/workflows/ci.yml` | format check, lint, typecheck, test on every push and PR |

## How the pieces fit together

### 1. One repo, six packages

npm workspaces treat each folder under `apps/` and `packages/` as its own package (`@bayview/api`, `@bayview/shared`, ...). `npm install` at the root symlinks them into `node_modules/@bayview/`, so the API can `import { parseServerEnv } from '@bayview/shared'` like any other library.

The internal packages export their **TypeScript source** directly (`"exports": { ".": "./src/index.ts" }`). Nothing is compiled ahead of time: `tsx` compiles on the fly for the API and worker, and Vite does the same for the web app. That keeps Phase 0 simple; a real build step comes with the Docker images in Phase 6.

### 2. Shared contracts (Zod)

A Zod schema is a runtime validator and a TypeScript type in one place. The health schema shows the pattern every later API will follow:

- The API's handler returns `HealthResponse` (the type inferred from the schema), so TypeScript checks the shape at compile time.
- The API test parses the real response with the schema, so a drift between code and contract fails the test.
- The web page parses what it fetched with the same schema, so it never trusts unvalidated data.

`serverEnvSchema` does the same job for configuration. The API and worker call `parseServerEnv(process.env)` at startup and exit with a clear list of problems if anything is wrong. The error names the variables but **never echoes their values**, because some are secrets. Two details:

- `.env` files turn `KEY=` into an empty string, so `parseServerEnv` treats empty strings as "not set" and the defaults apply.
- The key-length check uses `atob` instead of Node's `Buffer`, so `@bayview/shared` stays safe to import in the browser.

### 3. Config and secrets

```
.env.example  --(npm run setup:env)-->  .env  --(node --env-file-if-exists)-->  process.env  --(parseServerEnv)-->  typed config
 committed                              gitignored                              API / worker                     validated
```

- `setup-env.mjs` copies `.env.example` and fills `SESSION_SECRET` (48 random bytes) and `APP_ENCRYPTION_KEY` (exactly 32 random bytes, base64, for AES-256-GCM in Phase 2). It never prints them, and it refuses to overwrite an existing `.env` without `--force`, because a new encryption key would make saved secrets unreadable.
- Node 24 loads `.env` itself (`--env-file-if-exists`), so there's no `dotenv` dependency.
- Both loggers use `LOG_REDACT_PATHS` from `packages/core`, so fields like `password`, `bindPassword`, `webhookUrl` and cookies are replaced with `[redacted]` even if logged by mistake. A worker test proves it.

### 4. Runtime shape in development

```
npm run dev  (concurrently)
 ├─ [api]    tsx watch → Fastify on 127.0.0.1:4000
 ├─ [worker] tsx watch → no port; future scheduler
 └─ [web]    Vite on localhost:5173 ── /api/* proxied ──► :4000

Postgres (Docker) on 127.0.0.1:5433   (unused until Phase 1)
```

The browser only ever talks to `:5173`. Vite forwards `/api/*` to the API, so there's no CORS to configure, and the same relative URLs will work in Docker, where the API serves the built web app on `:3000`.

The API is split into `app.ts` (`buildApp()`, which builds the Fastify instance without listening) and `server.ts` (reads env, listens, handles shutdown). Tests use `app.inject()` to send fake requests without opening a port.

### 5. Quality gate

One root config for each tool, shared by every package:

- **TypeScript** (`tsconfig.base.json`): `strict`, plus `noUncheckedIndexedAccess` (array/object lookups may be `undefined`). Each package only runs `tsc --noEmit`; nothing is emitted.
- **ESLint** (`eslint.config.mjs`): type-aware typescript-eslint rules; `no-explicit-any` is an error (allowed only with a disable comment explaining why); React hooks rules for the web app.
- **Prettier**: formats code only; the hand-written Markdown docs are excluded.
- **Vitest** (`vitest.config.ts`): finds `test/**/*.test.ts` in every package. 11 tests today.
- **CI** runs the same four commands on Ubuntu with Node 24, which also proves the project isn't Windows-only.

### 6. Reachability spike

The PRD's top risk was that Docker containers can't reach the VMware NAT network (`10.10.10.0/24`). The spike is one dependency-free Node script that tries each lab target (TCP, a real UDP DNS query, HTTP/HTTPS) and prints a Markdown table. `spike:docker` runs the same script inside a throwaway `node:24-alpine` container, so the two results can be compared directly.

## Spike results (15 Dec 2026)

**The lab was powered off, so the spike is inconclusive and deferred to before Phase 6.** Phases 1 and 2 don't need the lab.

| Target | Check | Windows host | Docker container |
|---|---|---|---|
| DC01 LDAPS | TCP 10.10.10.10:636 | ❌ timed out | ❌ timed out |
| DC01 DNS | TCP 10.10.10.10:53 | ❌ timed out | ❌ timed out |
| DC01 DNS query | UDP 53, A `bayview.local` | ❌ timed out | ❌ timed out |
| osTicket | HTTP 10.10.10.1:8080 | ❌ refused | ❌ refused |
| Snipe-IT | HTTP 10.10.10.1:8081 | ❌ refused | ❌ refused |
| FW01 web UI | HTTPS 10.10.10.3 | ❌ timed out | ❌ timed out |

What this does tell me:

- **Timed out** means nothing answered: DC01 and FW01 are off.
- **Refused** means a machine answered "nothing is listening on that port". `10.10.10.1` is the host's own `VMware Network Adapter VMnet8`, so the network path exists, but the osTicket and Snipe-IT containers weren't running.
- The container got the same fast "refused" as Windows, which hints that Docker Desktop can route to VMnet8. Only a run with the lab up will confirm it.
- Whatever the result, the plan doesn't change: lab mode runs natively on Windows; Docker is for demo mode.

To re-run: start the VMs and the osTicket/Snipe-IT containers, then `npm run spike` and `npm run spike:docker`, and paste both tables here.

## Spike results, lab up (16 Dec 2026)

Re-run with DC01, FW01 and the osTicket and Snipe-IT containers running. **Everything is reachable from both Windows and a Docker container.**

| Target | Check | Windows host | Docker container |
|---|---|---|---|
| DC01 LDAPS | TCP 10.10.10.10:636 | ✅ 45 ms | ✅ 40 ms |
| DC01 DNS | TCP 10.10.10.10:53 | ✅ 43 ms | ✅ 38 ms |
| DC01 DNS query | UDP 53, A `bayview.local` | ✅ 44 ms, server answered (ENOTFOUND) | ✅ 31 ms, server answered (ENOTFOUND) |
| osTicket | HTTP 10.10.10.1:8080 | ✅ 66 ms, HTTP 200 | ✅ 73 ms, HTTP 200 |
| Snipe-IT | HTTP 10.10.10.1:8081 | ✅ 150 ms, HTTP 302 | ✅ 152 ms, HTTP 302 |
| FW01 web UI | HTTPS 10.10.10.3 | ✅ 106 ms, HTTP 200 | ✅ 66 ms, HTTP 200 |

What this tells me:

- **The PRD's top risk didn't happen:** Docker Desktop containers reach the VMware NAT network (`10.10.10.0/24`) through the host. Lab mode still runs natively, as planned, but Docker would also work.
- **DNS works.** ENOTFOUND is a real answer from DC01's DNS server. It came back because the query used the assumed domain `bayview.local`; the lab's AD domain is **`bayview.internal`**. The example targets file now queries that name.
- Snipe-IT's 302 is its redirect to the login page, so the lab monitor checks `/login` directly.
- FW01's web UI certificate is valid until 4 Jan 2028.

## Decisions and deviations

- **Kickoff docs moved to the repo root** (`PRD.md`, `PLAN.md`, `README.md`, `DESIGN-PROMPT.md`) to match PLAN §3 and the README links. *(Phase 1: `PRD.md`, `PLAN.md` and `DESIGN-PROMPT.md` moved to `docs/`; only `README.md` stays at the root.)*
- **`API_HOST` added** (default `127.0.0.1`; Docker will use `0.0.0.0`). Not yet in the README's environment table.
- **esbuild's install script is denied** (`allowScripts` in `package.json`). npm 12 blocks dependency install scripts by default; esbuild's only re-checks its prebuilt binary, which works without it.
- **Tailwind, TanStack Query and React Router** wait until Phase 1, when real UI starts.
- **CI actions** use `actions/checkout@v7` and `actions/setup-node@v7`; v4 triggered a Node 20 deprecation warning.
- **`.gitattributes` forces LF line endings** so files don't flip between Windows and CI.
- The Postgres password in `docker-compose.yml` (`bayview`) is a local-only dev value, and the port is bound to `127.0.0.1` so it isn't reachable from the LAN.

## Run and verify

```powershell
npm install
npm run setup:env      # run twice: the second run refuses to overwrite
npm run db:up          # "Container bayview-status-db-1 Healthy"
npm run dev            # [api] listening on :4000, [worker] started, [web] on :5173
# open http://localhost:5173 -> "✔ API is up"
npm run lint; npm run typecheck; npm test
npm run db:down
```

## Still open

- Re-run the spike with the lab up (before Phase 6).
- ~~Test the full setup from a fresh clone.~~ Done 15 Dec 2026: clone → install → setup:env → db:up → dev all worked.
- Open questions from the PRD: OpenVPN on UDP or TCP; AD domain name (DC01 is `10.10.10.10`).

## Self-check before Phase 1

I should be able to answer these without looking:

1. Why do the internal packages export `.ts` files, and what runs that TypeScript in dev?
2. What three places use `healthResponseSchema`, and what does each one catch?
3. Why does `setup:env` refuse to overwrite `.env`, and what would break if `APP_ENCRYPTION_KEY` changed?
4. How does a request from the web page at `:5173` reach the API at `:4000`?
5. Why is `buildApp()` separate from `server.ts`?
6. What's the difference between "timed out" and "refused" in the spike, and what did each tell me about the lab?
