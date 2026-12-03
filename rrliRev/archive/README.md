# RouteX Archive (Historical, Not Authoritative)

This folder holds superseded RouteX material kept for project history only.

**Nothing in this folder describes the current system.** Documents here may mention removed features (for example the 6-sheet finance workbook import), plan a database schema that was never built, or describe RouteX as "frontend only / backend planned". For the current behavior, read [`../docs/README.md`](../docs/README.md) and the code.

Nothing in the application, build, tests, or deployment reads from this folder.

| Folder | Contents | Why it was archived |
| :--- | :--- | :--- |
| `old-documentation/` | `CENTRAL_REQUIREMENTS_AND_SYSTEM_DESIGN.md` (former "master source of truth"), `REVISED_SCOPE_AND_AUTH_FOUNDATION.md` | Superseded by the knowledge base. The central requirements document described the Supabase backend as not yet built, the removed finance import, and a planned schema (`delivery_locations`, `delivery_expenses`, `subcontractor_expense`) that differs from the implemented one. |
| `historical-notes/` | Stage 2 and 3 progress reports, the November 2026 backend stabilization report, and `reviews/` (implementation reports, audits, checklists from November 2026) | Point-in-time reports. Useful context for why decisions were made; their test counts, route counts, and feature lists are out of date. |
| `old-design-references/` | UI/UX audit (Nov 1, 2026), UI consistency audit report, and the Nov 21, 2026 diagram notes (conceptual ERD, activity diagrams, roles) | Audit backlogs and diagram planning notes, not specifications. The diagram notes themselves say they must be reconciled with the repository. |
| `reference-materials/` | `RouteX_Centralized_System_Company_Overview.pdf` (two versions), `RouteX_Revisions_QA_Checklist.pdf` | Exported reference PDFs previously kept at the project and repository roots. The `.previous-version.pdf` copy came from the repository root and differs from the other copy. |

Archived in the December 2026 repository cleanup. Files were moved with `git mv`, so `git log --follow <file>` shows their full history.
