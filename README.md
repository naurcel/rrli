# RouteX — Redeemed Route Logistics Inc. (RRLI)

This repository contains **RouteX**, RRLI's internal delivery operations system. It manages deliveries and drop-off locations, proof-of-delivery documents, trucks and crew, truck profitability, company finance entries, reports, and user management.

All application code and current documentation are in [`rrliRev/`](./rrliRev/README.md).

```text
rrli/
├── rrliRev/                 # The RouteX Next.js application (code, tests, docs, Supabase migrations)
│   ├── docs/                # Current documentation (start at docs/README.md)
│   └── archive/             # Superseded documents, kept for history
├── .github/workflows/       # CI: typecheck, tests, build, Postgres parity and RLS checks
└── tsconfig.json            # Editor-level TypeScript config pointing at rrliRev/
```

## Quick Start

Requires Node.js 22+ and npm.

```bash
cd rrliRev
npm install
npm run dev          # http://localhost:3000/login
```

Without Supabase variables, RouteX runs in preview mode with fictional data and local accounts (for example `admin` / `admin`). See [`rrliRev/README.md`](./rrliRev/README.md) for commands and configuration, and [`rrliRev/docs/README.md`](./rrliRev/docs/README.md) for the documentation index.

## Verification

```bash
cd rrliRev
npm test             # 415 tests
npm run typecheck
npm run build
```
