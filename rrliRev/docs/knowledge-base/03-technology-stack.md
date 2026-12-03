# Knowledge Base: 03 — Technology Stack

> **Last verified against code:** 2026-12-03 (versions from `package.json` / installed `node_modules`)

---

## 1. Runtime and Libraries

| Layer | Technology | Version | Used for |
| :--- | :--- | :--- | :--- |
| Framework | Next.js (App Router, Turbopack) | `16.4.6` | Pages, Route Handlers, request proxy (`src/proxy.ts`) |
| UI | React / React DOM | `19.3.0` | Components |
| Language | TypeScript | `^5` (5.9 installed) | Strict typechecking (`tsc --noEmit`) |
| Validation | Zod | `^4.6.7` | Request payload validation in Route Handlers |
| Database / Auth / Storage | Supabase (`@supabase/supabase-js`, `@supabase/ssr`) | `^2.118.0`, `^0.12.7` | PostgreSQL with RLS, Supabase Auth, private Storage |
| Spreadsheets | SheetJS `xlsx` | `^0.18.5` | Delivery Excel import, XLSX exports, Archive Machine workbooks |
| Notifications | `sonner` | `^2.0.8` | Toasts |
| Icons | `lucide-react` | `^1.77.0` | Icons |
| Server boundary | `server-only` | `^0.0.1` | Prevents server modules from being bundled for the client |
| Cryptography | Node.js `crypto` | built-in | Argon2id hashing (`src/lib/auth/argon2id.ts`), HMAC-SHA256 session tokens |
| Tests | Node.js test runner | built-in | `node --test --experimental-strip-types` |

Typography uses **Readex Pro**, loaded from Google Fonts in `src/app/layout.tsx`. Without network access the browser falls back to system fonts; the app itself still runs.

There is no Tailwind, PostCSS, or ESLint configuration in the project. Styling is plain global CSS.

CI (`.github/workflows/financial-integrity.yml` at the Git repository root) runs on Node.js 22 and uses Supabase CLI `v3.3.0`.

## 2. Directory Structure

```
rrliRev/
├── archive/                 # Superseded docs and reference PDFs (not authoritative)
├── docs/
│   ├── README.md            # Documentation index
│   ├── SMALL_MOCK_DATABASE.md
│   ├── knowledge-base/      # This knowledge base (01–14) + routex-erd.drawio
│   └── design/              # Design system documentation
├── public/
│   ├── branding/            # Logos, emblem, login carousel photos
│   ├── images/              # RouteX light/dark logos (Settings → About)
│   ├── profiles/            # Seed profile photo
│   └── samples/             # Sample import CSV and sample archive JSON
├── scripts/
│   ├── seed-small-mock-database.ts   # npm run seed:small-mock
│   ├── backup-database.ts            # npm run db:backup
│   ├── restore-database.ts           # npm run db:restore
│   └── refresh-databases.ts          # npm run db:refresh
├── src/
│   ├── app/
│   │   ├── (workspace)/     # Authenticated pages (dashboard, deliveries, drivers→redirect,
│   │   │                    #   finance, permissions, pod-documents, reports, settings,
│   │   │                    #   truck-profitability, user-management)
│   │   ├── api/             # Route Handlers (28)
│   │   ├── initial-setup/   # First-login setup wizard
│   │   ├── login/
│   │   ├── globals.css      # Main global stylesheet
│   │   └── layout.tsx       # Root layout; imports globals.css and src/styles/*.css
│   ├── components/          # Shared and page-level components; ui/ holds primitives
│   ├── features/            # archive, audit, auth, dashboard, deliveries, finance,
│   │                        #   permissions, reports, ui, users
│   ├── lib/                 # audit, auth, backdating, config, navigation, supabase, format.ts
│   ├── styles/              # components, login, initial-setup, delivery-import,
│   │                        #   permissions, print, overrides (global CSS)
│   └── proxy.ts             # Request proxy (Next 16 replacement for middleware)
├── supabase/
│   ├── migrations/          # Active migration history (applied by `supabase db reset/push`)
│   ├── migrations_archive/  # Pre-consolidation migrations, kept for history
│   ├── tests/               # SQL parity and RLS audit scripts run in CI
│   └── seed_baseline.sql
├── AGENTS.md, CLAUDE.md     # Instructions for AI coding agents
├── next.config.ts, tsconfig.json, package.json, package-lock.json
└── .env.example
```

## 3. Commands

Run from `rrliRev/`:

```powershell
npm install          # install dependencies
npm run dev          # http://localhost:3000
npm test             # all test suites (see 13 — Testing)
npm run typecheck    # tsc --noEmit
npm run build        # production build
npm run seed:small-mock   # seed the small fixture into a local/disposable Supabase DB
npm run db:refresh        # DESTRUCTIVE, see warning below
npm run db:backup         # full backup of the .env.local project (adds one audit entry); see 14 — Backup and recovery
npm run db:restore        # restore a backup into a new, empty project; see 14
```

> [!CAUTION]
> `npm run db:refresh` (`scripts/refresh-databases.ts`) resets the preview-mode store. If `.env.local` or `.env` contains `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`, it **deletes every row** in `delivery_documents`, `delivery_dropoffs`, `deliveries`, and `company_expenses` in that Supabase project and re-inserts fixture data. It has no production guard. Run it only when the environment points at a local or disposable database.

## 4. Conventions Enforced by the Codebase

1. **Global CSS only.** Styles live in `src/app/globals.css` and `src/styles/*.css` (all imported once in `src/app/layout.tsx`). Do not add `*.module.css` files.
2. **No button shadows.** Buttons use backgrounds, borders, and a small hover lift.
3. **Preview mode must keep working.** Every Route Handler needs a path that works when Supabase is not configured.
4. **`next.config.ts`** sets `cleanDistDir: false`, honours `NEXT_DIST_DIR`, and pre-creates some `.next` route directories during `next build`.
