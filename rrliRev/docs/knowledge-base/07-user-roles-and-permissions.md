# Knowledge Base: 07 — User Roles & Permissions (RBAC)

> **Last verified against code:** 2026-12-03
> Sources: `src/lib/auth/rbac.ts`, `permission-engine.ts`, `route-policy.ts`, `server-session.ts`, and the permission checks in `src/app/api/**/route.ts`.

---

## 1. Model

- **Permissions** (22, `PERMISSIONS` in `rbac.ts`): `dashboard:view`, `deliveries:{view,create,edit,delete,complete}`, `imports:{upload,review_confirm}`, `pod:view`, `profitability:{view,manage,delete}`, `reports:{view,export}`, `finance:{view,manage,delete}`, `users:{view,manage,delete}`, `settings:{view,manage}`.
- **Built-in roles** (`ROLE_PERMISSIONS`):

| Role | Permissions |
| :--- | :--- |
| `hr`, `secretary`, `customer_representative` | **View-only set:** `dashboard:view`, `deliveries:view`, `pod:view`, `profitability:view`, `finance:view`, `reports:view`, `settings:view` |
| `finance` | View-only set + `finance:manage`, `reports:export` |
| `operations` | View-only set + `deliveries:create/edit/delete/complete`, `imports:upload/review_confirm`, `profitability:manage/delete`, `reports:export` |
| `admin` | Operations set + `finance:manage`, `finance:delete`, `users:view/manage/delete`, `settings:manage` |

- **Superadmin:** a single account, held by the company President (`is_superadmin`, enforced by a unique partial index). It has every permission unconditionally and cannot be modified, deactivated, demoted, or deleted by others (`SUPERADMIN_IMMUTABLE`). Only the Superadmin may grant or revoke the `admin` role, edit Admin permissions or departments (`SUPERADMIN_AUTHORITY_REQUIRED`), archive departments, permanently delete user accounts and see the Historical / Deleted users tab, purge audit logs, use Settings → Superadmin Data Management (`/api/admin/clear-data`), and call `/api/admin/override` and `/api/admin/refresh-databases` (the latter is disabled in production). Admin and Superadmin otherwise share the same 22 permissions. These Superadmin-only powers are not grantable permissions; the Permissions page lists them read-only in a **Superadmin Only** section when the Superadmin is selected (`SUPERADMIN_EXCLUSIVE_AUTHORITIES` in `permission-ui-model.ts`). Drop-off locations are edited as part of a delivery, so they fall under `deliveries:edit`; there is no separate drop-off permission.
- **Effective permissions** (`resolveEffectivePermissions`):
  1. Superadmin has everything.
  2. Permissions from all assigned roles (built-in and custom) and active departments are added together; archived departments grant nothing. Accounts with no departments fall back to their role's set.
  3. Individual **custom grants** add permissions.
  4. Individual **custom restrictions** remove permissions and override everything above (except Superadmin).

In Supabase mode, custom roles are stored in the `public.custom_roles` table (`custom-role-db.ts`) and survive restarts. The server caches them for permission checks and refreshes the cache at most every 5 seconds. If a role change cannot be saved, it is undone and the API returns 503. In preview mode, custom roles live only in memory. Departments are still stored in server memory (`department-store.ts`) in both modes, so they do not persist across server restarts.

## 2. Capability Matrix (built-in roles, no custom grants)

✓ = allowed, 👁 = view only, ✗ = not allowed.

| Capability | Admin | Operations | Finance | HR / Secretary / Customer Rep | Enforced by |
| :--- | :---: | :---: | :---: | :---: | :--- |
| View dashboard, deliveries, PODs, trucks, finance, reports, settings | ✓ | ✓ | ✓ | ✓ | route policy + `*:view` |
| Record delivery | ✓ any date ≥ 2024 | ✓ 3-working-day window | ✗ | ✗ | `deliveries:create` |
| Edit delivery | ✓ | ✓ window / approved request | ✗ | ✗ | `deliveries:edit` |
| Delete delivery | ✓ | ✗ | ✗ | ✗ | `deliveries:edit` + Admin/Superadmin check |
| Excel delivery import / undo | ✓ | ✓ | ✗ | ✗ | `imports:upload` |
| Upload POD / supporting documents | ✓ | ✓ | ✗ | ✗ | `deliveries:edit` |
| Submit delivery backdating request | ✓ | ✓ | ✗ | ✗ | `deliveries:edit` |
| Add / edit trucks, truck photos | ✓ | ✓ | ✗ | ✗ | `profitability:manage` |
| Delete truck | ✓ | ✗ | ✗ | ✗ | `profitability:manage` + Admin/Superadmin check |
| Add / edit / deactivate / **delete** crew | ✓ | ✓ | ✗ | ✗ | `profitability:manage` (no admin-only check on crew delete) |
| Record / edit company finance entries | ✓ any date ≥ 2024 | ✗ | ✓ 1-working-day window | ✗ | `finance:manage` |
| Delete company finance entries | ✓ | ✗ | ✗ (unless granted `finance:delete`) | ✗ | `finance:delete` |
| Submit finance backdating request | ✓ | ✗ | ✓ | ✗ | `finance:manage` |
| Approve / reject backdating requests | ✓ | ✗ | ✗ | ✗ | `users:manage` |
| Export reports | ✓ | ✓ | ✓ | ✗ | `reports:export` |
| Data Export tab (Settings) | ✓ download directly | ✓ request, needs approval | ✓ request, needs approval | ✗ | `canAccessDataExportTab`, `canRequestDataExports` |
| Approve data export requests | ✓ | ✗ | ✗ | ✗ | `canApproveDataExports` (Admin/Superadmin) |
| User management, permissions, audit log | ✓ | ✗ | ✗ | ✗ | `users:manage` |
| Custom roles (`/api/roles` writes) | ✓ | ✗ | ✗ | ✗ | `settings:manage` |
| Clear data (`/api/admin/clear-data`) | ✓ | ✗ | ✗ | ✗ | `users:manage` |
| Own profile, password, security question | ✓ | ✓ | ✓ | ✓ | signed in |

## 3. Enforcement Layers

1. **Proxy and route policy:** page requests without the required permission are redirected; API requests without a session get `401`.
2. **Route Handlers:** `verifyServerPermission()` returns `401` (no session) or `403` (missing permission) before any work is done. Some handlers add Admin/Superadmin checks (deleting deliveries and trucks).
3. **UI:** buttons and forms are hidden or disabled with the same helpers (`canMutateDeliveryRecords`, `canManageCompanyExpenses`, `canManageTrucks`, …). The UI is not a security boundary.
4. **Database (Supabase mode):** row-level security; see [05 — Database](./05-database-documentation.md) §3.

## 4. Permissions Manager

`DiscordPermissionsManager` (User Management → Permissions; `/permissions` redirects there) shows roles and members on the left and a permission canvas on the right:

- Department chips.
- Permissions grouped into plain-language categories.
- Toggles showing whether each permission is **Granted by Role**, a **Custom Grant**, or **Restricted**.
- A floating "unsaved changes" bar.

Superadmin rows are shown as protected.
