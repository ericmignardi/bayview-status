# Phase 1 notes: data model, auth and audit

> Drafted with Claude Code at the end of Phase 1 (15 Dec 2026). PLAN.md asks for these notes in my own words, so the self-check questions at the end are there for me to answer before Phase 2.

## What Phase 1 delivered

Staff can sign in, admins manage accounts, and every staff action lands in an audit log. Stories: **US-01, US-02, US-19**. 85 tests (unit + API against a real Postgres), green in CI.

| Piece | Where | What it does |
|---|---|---|
| Data model | `packages/db/prisma/schema.prisma` + `migrations/…_init` | All 16 tables from PRD §7 |
| DB client | `packages/db/src/client.ts` | `createPrismaClient(url)`: Prisma 7 talking to Postgres through the `pg` driver |
| Seed | `packages/db/src/seed/base.ts`, `seed.ts` | First admin + 3 groups / 5 services; safe to run again |
| Password + session helpers | `packages/core/src/auth/` | argon2id hashing; session token and expiry rules |
| Shared contracts | `packages/shared/src/{enums,api,auth,users,audit}.ts` | Zod schemas used by both the API and the web app |
| API plugins | `apps/api/src/plugins/` | `errors` (one error shape), `csrf`, `auth` (session → `request.user`) |
| API routes | `apps/api/src/routes/staff/` | auth, users, audit |
| Audit helper | `apps/api/src/lib/audit.ts` | `writeAudit()`: one `AuditLog` row per staff action |
| Web | `apps/web/src/` | Sign-in, protected `/admin` layout, Users, Audit log, 403 page |
| CI | `.github/workflows/ci.yml` | Adds a Postgres service container and a web build |

## How the pieces fit together

### 1. The database layer

- `schema.prisma` is the single description of the tables. `npm run db:migrate` compares it with the database and writes a SQL migration file; migrations are committed, so every machine (and CI) builds the same schema with `migrate deploy`.
- Prisma 7 changed two things: the connection URL lives in `prisma.config.ts` (which loads the root `.env` itself), and the generated client is TypeScript written into `packages/db/src/generated/`. That folder is gitignored and rebuilt by `postinstall` after every `npm install`.
- Prisma talks to Postgres through the `pg` driver (`@prisma/adapter-pg`), the same driver the API will use for `LISTEN` in Phase 3.
- Enums exist twice: in Prisma (for the database) and in `packages/shared` (for the browser, which must never import Prisma). `packages/db/test/enums.test.ts` fails if they drift.
- Ids are UUIDv7, which are time-ordered, so audit rows sort correctly even within the same millisecond. `CheckResult` uses a BIGSERIAL because it's the high-volume table.
- Every timestamp is `timestamptz`, stored in UTC.

### 2. Signing in, step by step

```
Browser ──POST /api/auth/sign-in {email,password} + X-Requested-With──► API
  1. csrf hook: header missing? → 403
  2. rate limit: 6th attempt this minute from this IP? → 429 + Retry-After
  3. Zod: trims and lower-cases the email
  4. find user → argon2 verify (or a dummy verify if the email doesn't exist)
  5. any failure → audit auth.sign_in_failed, same 401 "Email or password is incorrect"
  6. success → random 32-byte token
              DB stores sha256(token) as Session.id, expiresAt = now + 8 h
              cookie bvs_session = token, signed with SESSION_SECRET, httpOnly, SameSite=Lax
```

On every later request the auth plugin checks the cookie's signature, hashes the token, looks up the session, rejects it if it has expired or the user is disabled, pushes `expiresAt` forward when the last update was more than a minute ago (the "8 h of inactivity" sliding window), and sets `request.user`. Route guards are one line: `requireAuth` (401) or `requireRole('ADMIN')` (403).

Why each defence exists:

- **Hashed session ids:** a copy of the `Session` table is useless to an attacker.
- **Dummy verify:** "no such email" takes as long as "wrong password", so response time doesn't reveal which accounts exist. Disabled accounts get the same message for the same reason.
- **CSRF header:** another website can't make the browser send a custom header without a CORS preflight, and the API never approves one. SameSite=Lax is a second layer.
- **Ending sessions:** disabling a user or resetting their password deletes their sessions, so they're signed out at once.

### 3. Users and audit

- The Users API is admin-only and parses every input with a shared Zod schema. An admin can't disable themselves (409), a duplicate email returns 409 with an `email` field error, and no response ever contains a password hash.
- `writeAudit()` records who, what, which entity, details and IP. Passwords never go into `details`.
- `GET /api/audit` is read-only (there are no write routes), newest first, filterable by user and action, and paginated.

### 4. One error shape, end to end

Every non-2xx response looks like `{ error: { code, message, fields? } }`. Zod validation errors become `400 VALIDATION` with per-field messages; unexpected errors are logged and become a generic 500, so stack traces never reach the browser. The web app's `api.ts` turns that shape into an `ApiError`. Forms show `fields` next to the right input, and they run the same Zod schema before sending, so most mistakes never reach the server.

### 5. The web app

```
main.tsx ── QueryClient (a 401 anywhere → session = null)
   └─ RouterProvider
        ├─ /                 Placeholder (status page arrives in Phase 5)
        ├─ /admin/sign-in    SignIn
        └─ /admin            AdminLayout (signed out → redirect to sign-in, remembering the page)
             ├─ index        AdminHome
             ├─ users        AdminOnly → Users      (technician → "Admins only" 403 page)
             └─ audit        AdminOnly → AuditLog
```

- `useSession()` asks `GET /api/auth/me`; a 401 there just means "signed out". Because any 401 clears the session, an expired session drops you back to sign-in.
- `AdminOnly` exists for clarity. The API enforces roles on every request regardless.
- The audit log keeps its filters and page in the URL, so the back button and bookmarks work.
- Styling is the design export's stylesheet (`styles/design.css`) plus its colour tokens exposed to Tailwind. Dark mode follows the OS.
- Times are formatted in America/Toronto whatever the browser's time zone. The tests cover the case where it's already the next day in UTC.

### 6. Tests

- **`unit` project:** no database (core helpers, shared schemas, CSRF, health, formatters).
- **`db` project:** files named `*.db.test.ts`. A global setup creates `bayview_status_test` and runs migrations; each test empties the tables, and files run one at a time because they share one database.
- CI runs the same tests against a Postgres service container, then builds the web app.
- `app.inject()` sends fake requests without opening a port, which keeps the API tests fast.

## Decisions and deviations

- **Kickoff docs moved again:** `PRD.md`, `PLAN.md` and `DESIGN-PROMPT.md` now live in `docs/`; only `README.md` stays at the root.
- **Prisma install scripts:** `@prisma/engines`' install script is allowed (it downloads the migration engine). `prisma`'s and `argon2`'s stay blocked: the first is only a Node version check, and argon2 ships prebuilt binaries.
- **Audit fix:** an npm `overrides` entry pins `effect` to ^3.22.6, clearing a ReDoS advisory in Prisma's CLI.
- **Hashed session id:** `Session.id` stores the token's SHA-256, not the raw token as PRD §7 implies.
- **Rate limit counts every sign-in attempt**, not only failed ones. The message uses the design's wording ("Wait about a minute…").
- **Self password reset** keeps the admin's current session; their other sessions end.
- **Left out of the designs** because they're outside PRD §6: forcing a password change at first sign-in, and the audit log's "From" date filter. The action filter lists exact actions grouped by `auth.*` and `user.*`.
- **Nav** shows only pages that exist, and hides Configure from technicians.
- **`npm run db:migrate -- --name x`** used to hang because npm swallowed `--name`; the root scripts now forward arguments.

## Run and verify

```powershell
npm install
npm run db:up
npm run db:migrate
# set ADMIN_PASSWORD (12+ characters) in .env
npm run db:seed
npm test
npm run dev    # open http://localhost:5173/admin
```

1. Sign in as the admin and add a technician.
2. Sign out, then sign in as the technician: Configure is hidden, and `/admin/users` shows "Admins only".
3. Sign back in as the admin and check the audit log.

## Still open

- Click through the pages in a browser (the automated check ran over HTTP only).
- Re-run the lab spike before Phase 6 (from Phase 0).

## Self-check before Phase 2

I should be able to answer these without looking:

1. Why does the database store `sha256(token)` and not the token, and what does the cookie signature add on top?
2. Walk through what happens on a request with an expired session cookie.
3. Why does a wrong email still run argon2?
4. What stops another website from disabling a user through my browser?
5. Where do field-level error messages come from, client side and server side?
6. Why do `*.db.test.ts` files run one at a time, and how does the test database get created?
