# Knowledge Base: 08 — Authentication & Security

> **Last verified against code:** 2026-12-03
---

## 1. Authentication Architecture

RouteX enforces a **fail-closed authentication boundary** split cleanly between Production (Supabase Auth only) and explicitly permitted Development/Test environments (Database-Free Preview Mode via `isLocalMockAuthEnabled()`).

- **Production (`NODE_ENV === "production"`):**
  - Authentication uses **Supabase Auth exclusively** (`/api/auth/login` → `supabase.auth.signInWithPassword`).
  - If Supabase configuration is missing in production, login and session resolution **fail securely (`503`)** rather than falling back to local accounts.
  - Failed Supabase authentication **never** falls back to local/mock credentials.
- **Development / Test:**
  - Local/mock authentication (`server-account-store.ts` + signed `routex_verified_session` cookie) is permitted only when `isLocalMockAuthEnabled()` is `true`: `NODE_ENV` is not `production` **and** Supabase is not configured. If Supabase is configured, development also signs in through Supabase Auth.

```mermaid
sequenceDiagram
    autonumber
    actor User as User Browser
    participant API as /api/auth/login
    participant Env as Config Guard (env.ts)
    participant Supa as Supabase Auth + user_profiles
    participant Local as Local Store (Dev/Test Only)

    User->>API: POST { identifier, password }
    API->>Env: Check isProductionEnvironment() & isSupabaseConfigured()
    alt Production without Supabase
        API-->>User: 503 Service Unavailable (Fail Closed)
    else Supabase Configured
        API->>Supa: Resolve email & signInWithPassword()
        alt Auth Fails or Inactive/Deleted
            API-->>User: 401 / 403 (Never falls back to local store)
        else Auth Succeeds
            API-->>User: 200 OK + Supabase Session Cookies
        end
    else Dev/Test & isLocalMockAuthEnabled()
        API->>Local: Verify Argon2id password hash
        API-->>User: 200 OK + Signed HTTP-Only routex_verified_session
    end
```

---

## 2. Session Management, Privilege Resolution & Cache Invalidation

### A. Trusted Authority Source (Zero `user_metadata` Trust)
- `src/lib/auth/server-session.ts` and `src/proxy.ts` **never** read `user.user_metadata` (`is_superadmin`, `designation`, `role`) for authorization.
- Privileges, roles, `is_superadmin`, `custom_grants`, `custom_restrictions`, `is_active`, and `is_permanently_deleted` are resolved strictly from **database records (`user_profiles`)** or server-controlled state.

### B. Immediate Cache Invalidation on Account Mutations
- Every administrative or self-service mutation in `src/app/api/users/route.ts` (role changes, permission grants/restrictions, department assignments, activation/deactivation, permanent deletion, username/contact updates) immediately invokes both:
  - `invalidateServerActorCache(...)`
  - `invalidateProxyProfileCache(...)`
- Deactivated (`is_active = false`) and permanently deleted (`is_permanently_deleted = true`) accounts lose access immediately across both API routes and middleware/proxy checks.

### C. Local Dev/Test Session Cookie (`routex_verified_session`)
- **Signing Algorithm:** HMAC-SHA256 (`crypto.createHmac("sha256", secret)`).
- **Session Secret:** `ROUTEX_SESSION_SECRET`. Outside Vercel, production throws if it is missing. On Vercel (`VERCEL` set) a missing secret falls back to a hard-coded value in `session-token.ts`, and non-production non-Vercel runs use a built-in development secret. The signed cookie is only accepted when local auth is enabled (non-production and Supabase not configured), so production deployments authenticate through Supabase regardless. Set an explicit secret anyway.
- **Cookie Security Flags:** `HttpOnly`, `SameSite=Lax`, `Path=/`, and `Secure` in HTTPS environments.
- **Lifetime:** 12 hours by default; 30 days with "Remember me" (`src/lib/auth/session-token.ts`).

---

## 3. Password Policies, Cryptography & Rate Limiting

### A. Argon2id Password & Security Answer Hashing
- RouteX uses **RFC 9106 Argon2id** (`$argon2id$`) for password hashes, security question answer hashes, and backup key hashes.
- Plaintext `legacySeedPassword` / `altSeedPassword` fallbacks have been completely removed; all seed and user accounts authenticate strictly against Argon2id hashes.
- Verification uses constant-time comparison (`crypto.timingSafeEqual`) to prevent timing side-channel attacks.

### B. RouteX Password Policy Standards
Enforced via [`src/lib/auth/password-policy.ts`](../../src/lib/auth/password-policy.ts):
- **Minimum Length:** 8 characters.
- **Complexity Requirements:** Uppercase letter (`A-Z`), lowercase letter (`a-z`), numerical digit (`0-9`), and special symbol (`!@#$%^&*()_+-=[]{}|;:,.<>?`).

### C. Username Format, Normalization & Login Rate Limiting
- Length: 3 to 30 characters (`[a-zA-Z0-9._-]`, starting with alphanumeric).
- Username lookup is **case-insensitive**; passwords are strictly **case-sensitive**.
- Login rate limit: 5 attempts per identifier per 5 minutes (`/api/auth/login`). Password recovery: 3 attempts per 5 minutes with a 10-minute lockout (`/api/auth/forgot-password`). Counters are kept in server memory (`src/lib/auth/rate-limiter.ts`), so they reset on restart and are per instance.

---

## 4. Superadmin Protection, RBAC & Account Lifecycle

### A. Single-Superadmin Authority
- `/api/users` enforces `SUPERADMIN_IMMUTABLE` (no user may modify, deactivate, demote, or delete the Superadmin account) and `SUPERADMIN_AUTHORITY_REQUIRED` (only the Superadmin may assign or revoke the `admin` role or edit Admin permissions/departments).
- Custom permission updates are validated against the canonical `PERMISSIONS` registry.

### B. First-Login Mandatory Setup (`/initial-setup`)
When an administrator provisions a new account with a temporary password:
1. The account has `must_change_password = true` and no security question.
2. Login returns `redirectTo: "/initial-setup"`. The workspace shell also redirects any such user there (`src/components/workspace-shell.tsx`).
3. The setup wizard (`src/app/initial-setup/initial-setup-solo-wizard.tsx`, `POST /api/auth/account` with `action: "initial-setup"`) requires a compliant new password, a security question and answer, and an emergency backup key before the workspace can be used.

### C. Self-Service & Admin-Assisted Password Recovery
- **Self-Service Recovery (`/api/auth/forgot-password`):** Case-insensitive username or email lookup checks Supabase `public.user_profiles` (via `createAdminSupabaseClient()` in production, with local store fallback in dev/test) to retrieve the security question or backup key without exposing stored hashes, issues a single-use 15-minute `recovery_token_hash`, and updates the password directly in Supabase Auth (`auth.admin.updateUserById`).
- **Backup key status:** using a backup key clears its hash and records `backup_key_used_at`. `GET /api/auth/backup-key` returns only `hasBackupKey`, `generatedAt`, and `usedAt` for the signed-in user, and Settings → Security shows them as an Active / Used / Not set up badge.
- **Admin-Assisted Recovery:** An Admin issues an audited temporary password reset or 24-hour recovery authorization from `/user-management`, flagging `must_change_password = true` and recording the event in `audit_logs`.
- **Production Endpoint Lockdowns:** `/api/admin/refresh-databases` is disabled in production (`403 REFRESH_DISABLED_IN_PRODUCTION`) and restricted to Superadmin only in non-production environments.

---

## 5. Database RLS, File Upload & HTTP Security Controls

- **Database Row-Level Security (`20261130000000_harden_rls_and_user_profiles.sql`):**
  - All `anon` privileges are revoked in PostgreSQL.
  - `user_profiles` uses column-level `SELECT`/`UPDATE` grants plus a `BEFORE UPDATE` trigger (`protect_user_profiles_privileged_columns()`) preventing direct client modification of `role`, `roles`, `is_superadmin`, `is_active`, `custom_grants`, `custom_restrictions`, `security_answer_hash`, `backup_key_hash`, and recovery fields.
  - `audit_logs` `SELECT` is restricted to Admin/Superadmin/service_role.
- **File Upload Validation:**
  - POD documents (`src/app/api/deliveries/documents/route.ts`): PDF, JPEG, PNG, WebP; max 10 MB.
  - Supporting documents (`src/app/api/deliveries/supporting-documents/route.ts`): `allowedSupportingMimeTypes`; max 15 MB.
  - Truck photos (`src/app/api/trucks/photo/route.ts`): `ALLOWED_TRUCK_IMAGE_MIME_TYPES`; data URL max 3 MB.
- **Redirect Safety:** return paths (`?next=...`) are validated (`sanitizeReturnPath`, `isValidInternalReturnPath`) to block open redirects.
- **HTTP security headers:** none are configured in `next.config.ts` or `src/proxy.ts` (no `X-Frame-Options`, `Content-Security-Policy`, etc.). Any such headers must come from the hosting platform.
