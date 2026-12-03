# RouteX (`rrliRev`)

RouteX is the internal delivery operations system for Redeemed Route Logistics Inc. (RRLI). It covers deliveries and drop-off locations, proof-of-delivery documents, trucks and crew, truck profitability, company finance entries, reports, and user management.

## Stack

Next.js 16 (App Router, Turbopack) · React 19 · TypeScript 5.9 · Zod 4 · Supabase (Postgres, Auth, Storage) · `xlsx` for spreadsheet import/export · Node's built-in test runner. Details: [03 — Technology Stack](./docs/knowledge-base/03-technology-stack.md).

## Getting Started

Requires Node.js 22+ and npm.

```powershell
npm install
npm run dev        # http://localhost:3000/login
```

Without Supabase variables the app runs in **preview mode**: a built-in fictional dataset ([`docs/SMALL_MOCK_DATABASE.md`](./docs/SMALL_MOCK_DATABASE.md)) and local accounts, for example `admin` / `admin` (all accounts: [14 §5](./docs/knowledge-base/14-deployment-and-maintenance.md)). Preview data is not durable.

To use Supabase, copy `.env.example` to `.env.local` and fill in the values ([14 §2](./docs/knowledge-base/14-deployment-and-maintenance.md)). Never commit `.env*` files.

## Commands

| Command | Purpose |
| :--- | :--- |
| `npm run dev` | Development server |
| `npm test` | All tests (414) |
| `npm run typecheck` | TypeScript check |
| `npm run build` / `npm start` | Production build / serve |
| `npm run seed:small-mock` | Seed the fixture into a local or disposable Supabase database |
| `npm run db:refresh` | **Destructive:** deletes and reloads delivery and finance data in the configured Supabase project. Local or disposable databases only. |

## Structure

```text
rrliRev/
├── src/
│   ├── app/            # Pages (App Router) and API route handlers
│   ├── components/     # Shared UI components
│   ├── features/       # Domain logic, repositories, fixtures, tests
│   ├── lib/            # Auth/RBAC, config, formatting, Supabase clients
│   ├── styles/         # Global stylesheets (with src/app/globals.css)
│   └── proxy.ts        # Request proxy: session and route checks
├── supabase/           # migrations/, tests/, seed SQL, migrations_archive/ (history)
├── scripts/            # seed and refresh scripts
├── docs/               # Current documentation
└── archive/            # Superseded documents (not authoritative)
```

## Documentation

- [`docs/README.md`](./docs/README.md): documentation index (knowledge base, design system, fixture)
- [`AGENTS.md`](./AGENTS.md) / [`CLAUDE.md`](./CLAUDE.md): rules for contributors and AI agents
- [`archive/README.md`](./archive/README.md): what was archived and why
