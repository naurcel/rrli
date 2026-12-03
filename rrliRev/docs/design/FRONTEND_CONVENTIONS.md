# RouteX Frontend Architecture & Coding Conventions

> **Scope:** Directory organization, component boundaries, CSS authoring rules, state synchronization, return context patterns, and testing conventions for the RouteX frontend.  
> **Master Philosophy:** [`DESIGN_PHILOSOPHY.md`](./DESIGN_PHILOSOPHY.md)  
> **Last verified against code:** 2026-12-03

---

## 1. Directory Structure & Architectural Boundaries

RouteX uses the **Next.js App Router** (`src/app/`) with **React 19** and **TypeScript**, organized into route groups, reusable UI primitives, domain feature logic, and cross-cutting libraries:

```text
rrliRev/src/
├── app/                              # Next.js App Router entrypoints & global styles
│   ├── login/                        # Split-screen sign-in & password recovery (unauthenticated)
│   ├── initial-setup/                # First-login wizard (password, security question, backup key)
│   ├── (workspace)/                  # Authenticated operational workspace route group
│   │   ├── dashboard/                # Executive overview, KPIs, and recent deliveries
│   │   ├── deliveries/               # Deliveries ledger, filters, and requests queue
│   │   │   ├── [id]/                 # Dedicated full-page delivery inspection & navigator
│   │   │   ├── [id]/edit/            # Delivery editing route
│   │   │   ├── new/                  # Delivery recording form (locations & expenses)
│   │   │   └── import/               # Excel spreadsheet delivery bulk importer
│   │   ├── truck-profitability/      # Fleet performance and truck profitability ledger
│   │   │   └── [plate]/              # Dedicated truck unit-economics profile
│   │   ├── drivers/                  # Redirects to /truck-profitability (crew is managed there)
│   │   ├── finance/                  # Company finance ledger (Incoming / Outgoing entries)
│   │   ├── permissions/              # Redirects to /user-management#permissions
│   │   ├── pod-documents/            # Proof-of-delivery document compliance inspector
│   │   ├── reports/                  # Daily trip reports, templates, and export console
│   │   ├── settings/                 # Account profile, photo, & credentials management
│   │   └── user-management/          # Staff provisioning & immutable audit logs (Admin)
│   ├── api/                          # Next.js Server Route Handlers
│   │   ├── admin/                    # clear-data, override, refresh-databases (non-production)
│   │   ├── audit/                    # Audit event querying
│   │   ├── auth/                     # Session, login, logout, password recovery
│   │   ├── deliveries/               # Delivery CRUD, documents, import, and requests
│   │   ├── departments/              # Department definitions (in-memory)
│   │   ├── drivers/                  # Fleet crew status and registration
│   │   ├── finance/                  # Expenses CRUD, summary, and backdating tickets
│   │   ├── reports/                  # Report templates persistence
│   │   ├── roles/                    # Custom role definitions (in-memory)
│   │   ├── trucks/                   # Truck registration and deletion
│   │   └── users/                    # User account provisioning, roles, and status
│   └── globals.css                   # Primary stylesheet: tokens, layout, shared components
├── styles/                           # Further global stylesheets imported by app/layout.tsx after globals.css
│                                     # (components, overrides, login, initial-setup, permissions,
│                                     #  delivery-import, print, overrides — in that order)
├── components/                       # Shared application shell and reusable UI primitives
│   ├── operational-sidebar.tsx       # Collapsible navigation rail (expanded/collapsed states)
│   ├── operational-topbar.tsx        # Top bar with GlobalDateRangePicker & AccountControl
│   ├── global-date-range-picker.tsx  # Workspace date range filter (presets + calendar)
│   ├── table-pagination.tsx          # Page-number input pagination primitive
│   ├── search-buffer.ts              # Debounced search buffering helper
│   ├── delivery-filter-dropdown.tsx  # Multi-select client & truck filter dropdown
│   ├── backdating-tickets-modal.tsx  # Backdating requests queue dialog
│   ├── rounded-select.tsx            # Custom accessible dropdown select
│   └── sortable-table-header.tsx     # Three-state column sorting header
├── features/                         # Domain data models, pure calculation helpers, and repository logic
│   ├── audit/                        # Audit event formatting and UI state transformers
│   ├── deliveries/                   # Delivery domain models, validation, mock database, server repository
│   │   ├── delivery-domain.ts        # Pure calculation engine (revenue, expenses, net profit, margin)
│   │   ├── small-mock-database.ts    # Seeded fixture database for browser preview mode
│   │   ├── truck-registry.ts         # Truck fleet catalog and capabilities
│   │   └── driver-registry.ts        # Fleet crew catalog (drivers and helpers)
│   ├── finance/                      # Company finance entry models, recording policy, repository
│   ├── reports/                      # Report template definitions, aggregation, and Excel CSV generator
│   └── users/                        # User profile photo helpers and settings logic
└── lib/                              # Cross-cutting utilities & infrastructure
    ├── auth/                         # RBAC rules, session guards, password policies, Argon2id hashing
    ├── navigation/                   # Return context preservation (withReturnContext)
    ├── format/                       # Currency (PHP), percentage, and date formatters
    └── supabase/                     # Supabase client boundaries (browser & server SSR)
```

---

## 2. Navigation & Return Context Preservation

When navigating between ledger tables, detail pages (`/deliveries/[id]`), and creation forms:
- Use `withReturnContext(targetUrl, currentUrl, label)` from `src/lib/navigation/return-context.ts`.
- Encodes the origin URL, return label, active search query, filters, and page index.
- Detail and edit pages read `returnTo` and `returnLabel` to render a clean `← Back to [Label]` link, seamlessly returning dispatchers to their exact scroll and filter position.

---

## 3. Styling & Cascade Rules

- **Global Stylesheets Only (`src/app/globals.css` + `src/styles/*.css`):** Design tokens, layout grids, component classes, and dark theme overrides are authored in `globals.css` and the plain global stylesheets in `src/styles/`, all imported once by `src/app/layout.tsx`. Later imports win in the cascade (`overrides.css` comes after `components.css`).
- **Prohibition of CSS Modules (`*.module.css`):** CSS Modules are strictly prohibited due to Turbopack bundler requirements in Next.js 16.
- **Semantic Class Naming:** Use clear, hyphenated class names (`.records-card`, `.stat-card`, `.primary-action-button`, `.secondary-button`, `.routex-badge`).

---

## 4. State Synchronization in Preview Mode

In browser preview mode:
- Local mutations save to `localStorage` and broadcast custom DOM events (`BROWSER_PREVIEW_DELIVERIES_CHANGED`, `ROUTEX_COMPANY_EXPENSES_CHANGED`, `BROWSER_PREVIEW_TRUCKS_CHANGED`).
- Components listen to these events to synchronize state seamlessly across tabs and views without requiring manual page refreshes.

---

## 5. UI Architecture & Regression Protection Rules

To prevent recurring CSS regressions and layout breakages across pages:

1. **Canonical Z-Index Tokens:**
   - Always reference centralized elevation tokens (`--z-base: 1`, `--z-sticky: 100`, `--z-dropdown: 200`, `--z-modal-backdrop: 1000`, `--z-modal: 1050`, `--z-tooltip: 1200`).
   - Never declare arbitrary, uncoordinated z-index numbers (e.g. `z-index: 501`, `z-index: 99999`).
2. **Page-Level Scoping:**
   - Any page-specific styling rule must be prefixed by its unique page wrapper (e.g., `.settings-page-wrap`, `.deliveries-page`, `.finance-page-wrap`, `.user-management-page`).
   - Do not override shared component classes (like `.records-card`, `.stat-card`, `.secondary-button`) globally at the bottom of `globals.css`.
3. **Ban on Unconstrained Bare-Element Selectors:**
   - Never style unconstrained tags (`button { ... }`, `input { ... }`, `select { ... }`, `section { ... }`, `table { ... }`) in `globals.css`.
   - Element resets must only normalize fonts, box-sizing, and focus-visible outlines. All interactive and layout styles must use semantic CSS classes.
4. **App-Shell Viewport Scroll Containment:**
   - The RouteX app shell uses strict fixed-height viewport containment:
     - `html, body { height: 100%; overflow: hidden; }`
     - `.app-shell { height: 100vh; overflow: hidden; }`
     - `.main-content { height: 100vh; overflow-y: auto; }`
   - Never set `.main-content { overflow: visible }` or `html { overflow: auto }`, which breaks sticky headers and causes double scrollbars.

