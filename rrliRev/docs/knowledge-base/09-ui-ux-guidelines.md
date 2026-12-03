# Knowledge Base: 09 — UI/UX Guidelines

> **Last verified against code:** 2026-12-03
> Detailed design-system documentation (tokens, components, motion, typography) lives in [`../design/`](../design/README.md). This page lists the rules a contributor most often needs.

---

## 1. Visual Language

- Dense, legible operational screens; restraint over decoration.
- **Typography:** Readex Pro (Google Fonts, weights 300–800) with a system fallback. Monospace is reserved for waybill numbers, plate numbers, IDs, and `@usernames`. See [`TYPOGRAPHY_AND_HIERARCHY.md`](../design/TYPOGRAPHY_AND_HIERARCHY.md).
- **Color:** light mode by default, dark mode via `html[data-theme="dark"]`. Colors come from CSS custom properties; see [`DESIGN_TOKENS.md`](../design/DESIGN_TOKENS.md) for the effective values. Do not copy token values into other documents; they drift.

## 2. Styling Rules

1. **Global CSS only.** Styles live in `src/app/globals.css` and `src/styles/*.css`, imported once in `src/app/layout.tsx` in this order: `globals.css`, `components.css`, `login.css`, `initial-setup.css`, `delivery-import.css`, `permissions.css`, `print.css`, `overrides.css`. Later files override earlier ones. Do not create CSS Modules (`*.module.css`).
2. **No button shadows.** Buttons rely on background, border, and a small upward hover translation.
3. Every new style must work in both light and dark mode.

## 3. Layout

- `src/app/(workspace)/layout.tsx` (the workspace shell) is the only place that renders the sidebar and `.app-shell`. Pages render `<OperationalTopbar />` and a `content-wrap` container.
- Delivery details have their own page (`/deliveries/[id]`) with `<DeliveryNavigator />`; they are not shown in a drawer.

## 4. Tables and Pagination

- Use `<TablePagination />` (`src/components/table-pagination.tsx`). Users can type a page number and press Enter.
- **Dashboard Recent Deliveries:** 5 rows, no pagination.
- **All other tables:** 10 rows per page (deliveries, reports, truck lists, crew, truck trip history, POD documents, finance, users, audit log).

## 5. Status Language

Use **POD Attached** / **Missing POD**, **Incomplete**, **Completed**, **Cancelled**, and **Requests**. See [06 — Business Rules](./06-business-rules.md) §1 and [`UI_STATES_AND_FEEDBACK.md`](../design/UI_STATES_AND_FEEDBACK.md).

## 6. Settings Page

`/settings` uses tabs: **Account**, **Appearance**, **Security**, **Export Data** (for permitted roles), and **About**.
