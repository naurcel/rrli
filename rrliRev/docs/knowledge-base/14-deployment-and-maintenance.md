# Knowledge Base: 14 — Development Setup, Deployment & Maintenance

> **Last verified against code:** 2026-12-03

---

## 1. Local Development

Requirements: Node.js 22 or later (CI uses 22) and npm.

```powershell
cd rrliRev
npm install
copy .env.example .env.local   # optional; omit Supabase values for preview mode
npm run dev                    # http://localhost:3000/login
```

- **No Supabase variables:** the app runs in database-free preview mode with local accounts (§5).
- **Supabase variables set:** the app uses that Supabase project for data and sign-in, even on `localhost`. Point `.env.local` at a local or disposable project, not production, when experimenting.

## 2. Environment Variables

| Variable | Required | Used by |
| :--- | :--- | :--- |
| `NEXT_PUBLIC_SUPABASE_URL` | For Supabase mode | `src/lib/config/env.ts`, Supabase clients |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (or legacy `NEXT_PUBLIC_SUPABASE_ANON_KEY`) | For Supabase mode | Same. A service-role key here is rejected (`isServiceRoleKey`), and Supabase mode stays off. |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-side admin operations (user management, audit log, backdating tickets, storage); seed and refresh scripts | `createAdminSupabaseClient()`. **Never** prefix with `NEXT_PUBLIC_`. |
| `ROUTEX_SESSION_SECRET` | Recommended everywhere; required in non-Vercel production | HMAC signing of `routex_verified_session` (`src/lib/auth/session-token.ts`) |
| `ROUTEX_SEED_ENV=test` | Only to seed a hosted disposable project | `scripts/seed-small-mock-database.ts` |
| `NEXT_DIST_DIR` | Optional | `next.config.ts` build output directory |
| `NODE_ENV`, `VERCEL` | Set by the platform | Production checks; Vercel session-secret fallback |

`.env.example` lists the variables to copy. Real `.env*` files are git-ignored.

## 3. Database (Supabase)

1. Install the Supabase CLI (CI uses `v3.3.0`).
2. Local database: from `rrliRev/`, run `supabase start` and then `supabase db reset`. This applies everything in `supabase/migrations/` (CI does the same, creating `supabase/config.toml` with `supabase init` if it is missing).
3. Hosted project: `supabase link --project-ref <ref>`, then `supabase db push`.
4. Add schema changes as **new** migration files; never edit or delete applied ones. `supabase/migrations_archive/` is history only.
5. `supabase/seed_baseline.sql` holds baseline seed SQL.
6. Optional fixture seeding: `npm run seed:small-mock`. See [`../SMALL_MOCK_DATABASE.md`](../SMALL_MOCK_DATABASE.md) and its known issue.

> [!CAUTION]
> `npm run db:refresh` deletes all deliveries, drop-offs, delivery documents, and company finance rows in whatever Supabase project `.env.local` / `.env` points to. Use it only against local or disposable databases.

### Backup and recovery (SRS Appendix B, TBD-005 and TBD-006)

RouteX has **no automatic backups**: the Supabase project has no scheduled backups and no point-in-time recovery. The Superadmin keeps backups by hand. Recovery targets: at most one month of data lost (RPO), restored within 3 business days (RTO).

**Making a backup** (at least monthly, and after any large import or correction):

- **In the app:** Settings → Database Backup → Download Backup (Superadmin only; `GET /api/admin/backup`, audited as `database.backup_downloaded`). The JSON file holds every public table, every login account, and a list of stored files, but not the files themselves.
- **With the script:** `npm run db:backup [-- <folder>]` reads the project in `.env.local` and writes `backups/routex-backup-<time>/backup.json` plus `files/`, which holds every file in the `delivery-documents` bucket (PODs, supporting documents, truck photos). It changes no records; it adds one `database.backup_downloaded` audit entry under the Superadmin, as the button does (SRS DR-028). `backups/` is git-ignored.

Both include password hashes once migration `20261207000000_backup_auth_users` is applied, so restored users keep their passwords. Treat every backup as confidential: it holds personal data (RA 10173) and password hashes. Store it offline.

**Restoring** (into a new, empty project only):

1. Create a new Supabase project. Apply the migrations to it: `npx supabase link --project-ref <ref>`, then `npx supabase db push`.
2. Write its `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to a separate file, for example `.env.restore`. Do not use `.env.local`.
3. `npm run db:restore -- <backup folder or .json> --env-file .env.restore --check`. This reports schema differences and whether the target is empty, and changes nothing.
4. `npm run db:restore -- <backup> --env-file .env.restore --confirm <ref>`. This recreates the accounts with their original ids and loads the tables, parents first. It then puts back the delivery finalization timestamps and uploads the files when the backup folder has them. It refuses a target that already has data, and a target that lacks a column holding backed-up data (`--allow-missing-columns` overrides the second check). Accounts backed up without a hash need `--temp-password <pw>` and must change that password at their next sign-in.
5. Point the deployment's environment variables at the new project. Re-enter anything recorded after the backup from the Daily Trip Reports, and compare the dashboard totals with the last report.

> [!NOTE]
> Production differs from the migrations in places: for example, `delivery_activity.id` and `excel_import_rows.id` are bigint identity columns in production but uuids in the migrations. The restore lets the target generate those ids, since no other table references them, and `--check` lists every other difference before anything is written.

## 4. Deployment (Vercel)

The repository contains no `vercel.json`. The expected project settings, which are not verifiable from the repository, are:

- **Root Directory:** `rrliRev`. Framework preset Next.js; build command `npm run build`; install command `npm install`.
- **Environment:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ROUTEX_SESSION_SECRET`.
- Without Supabase variables a production deployment cannot sign anyone in (`503 AUTH_UNAVAILABLE`), because local accounts are disabled when `NODE_ENV=production`.

Apply new migrations to the hosted database before (or together with) deploying code that depends on them.

## 5. Preview-Mode Sign-In (local development only)

Seeded in `src/lib/auth/server-account-store.ts`. Each account can be reached by its role alias:

| Sign in as | Password | Role |
| :--- | :--- | :--- |
| `admin` | `admin` | Admin |
| `operations` | `operations` | Operations |
| `finance` | `finance` | Finance |
| `hr` | `humanresources` | HR |
| `secretary` | `secretary` | Secretary |
| `customerrep` | `customerrep` | Customer Representative |

A Superadmin seed account also exists (see `INITIAL_SERVER_ACCOUNTS`). These accounts work only when Supabase is not configured and `NODE_ENV` is not `production`. Login is rate limited to 5 attempts per 5 minutes per identifier.

## 6. Recurring Maintenance

- **Philippine holidays:** `PHILIPPINE_HOLIDAYS` in `src/features/deliveries/philippine-calendar.ts` lists holidays for 2024–2027 only. Add each new year before it starts, or working-day windows will treat that year's holidays as working days.
- **Preview runtime files:** `.routex-runtime/` (backdating requests, data export requests) and `data/truck-photos/` are local runtime state and are git-ignored; delete them to reset preview data.
- **Dependencies:** keep `package-lock.json` in sync (`npm install <pkg>` / `npm uninstall <pkg>`), then run all three verification gates ([13](./13-testing-and-quality-assurance.md)).

## 7. Keeping Documentation Current

1. The code is the source of truth. When behavior changes, update the affected knowledge-base page in the same change and refresh its "Last verified against code" date.
2. Update [`../README.md`](../README.md) if pages are added or removed, and `AGENTS.md` / `CLAUDE.md` if a rule for contributors changes.
3. Move superseded documents to [`../../archive/`](../../archive/README.md) instead of deleting them. Never cite archived documents as current.
