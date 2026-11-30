# Knowledge Base: 10 — API & Server Logic

> **Document Status:** `[Authoritative API Catalog]`  
> **Authority Level:** Authoritative Specification  
> **Master Source of Truth:** [`../CENTRAL_REQUIREMENTS_AND_SYSTEM_DESIGN.md`](../CENTRAL_REQUIREMENTS_AND_SYSTEM_DESIGN.md)  
> **Last Verified:** November 2026  
> **Location:** `rrliRev/docs/knowledge-base/10-api-and-server-logic.md`

---

## 1. Route Handlers Catalog & Specifications

All server-side endpoints are implemented as Next.js App Router Route Handlers located under [`src/app/api/`](file:///c:/Users/suchi/Documents/rrli/rrliRev/src/app/api/).

```mermaid
graph TD
    subgraph AuthAPI["Authentication (/api/auth)"]
        Login["POST /login"]
        Logout["POST /logout"]
        Me["GET /me"]
        Account["POST /account"]
        Forgot["POST /forgot-password"]
    end

    subgraph DeliveriesAPI["Deliveries (/api/deliveries)"]
        GetDeliveries["GET /deliveries"]
        PostDelivery["POST /deliveries"]
        SummaryDeliveries["GET /deliveries/summary"]
        ImportDeliveries["POST /deliveries/import"]
        DocsDeliveries["POST /deliveries/documents"]
        BackdatingTickets["GET, POST, PATCH /deliveries/backdating-tickets"]
    end

    subgraph FinanceAPI["Finance (/api/finance)"]
        GetExpenses["GET /finance/expenses"]
        PostExpense["POST /finance/expenses"]
        PutExpense["PUT /finance/expenses/[id]"]
        DeleteExpense["DELETE /finance/expenses/[id]"]
        FinanceSummary["GET /finance/summary"]
        FinanceImport["POST /finance/import"]
    end

    subgraph FleetCrewAPI["Fleet & Users"]
        Trucks["GET /api/trucks"]
        Drivers["GET, POST, DELETE /api/drivers"]
        Users["GET, POST, PUT, DELETE /api/users"]
        Audit["GET /api/audit"]
    end
```

> [!NOTE]
> **Implementation Status:** Route handlers execute with full RBAC validation. In current preview mode, handlers read and write to `small-mock-database.ts` and browser `localStorage`. Supabase SQL execution represents `[Planned Backend]`.

---

## 2. Authentication Endpoints (`/api/auth/*`)

### `POST /api/auth/login`
- **Request Body:** `{ username: string, password: string }`
- **Validation:** Username normalized to lowercase; password evaluated.
- **Response:** Sets `routex_session_token` HTTP-only cookie. Returns `{ ok: true, redirectUrl: "/dashboard" }`.

### `POST /api/auth/logout`
- Clears `routex_verified_session` cookie. Returns `{ ok: true }`.

### `GET /api/auth/me`
- Returns current actor profile: `{ ok: true, actor: { id, username, fullName, role, email, avatarUrl, securityQuestion } }`.

### `POST /api/auth/account`
- Supports actions: `update-profile-photo`, `change-username`, `change-password`, `change-security-question`.

---

## 3. Delivery Endpoints (`/api/deliveries/*`)

### `GET /api/deliveries`
- **Query Parameters:** `page`, `pageSize`, `search`, `status` (`all` | `completed` | `incomplete`), `client`, `truck`, `startDate`, `endDate`, `sortField`, `sortDirection`.
- **Response:** `{ ok: true, items: DeliveryLedgerItem[], total, page, pageSize, pageCount, filters }`.

### `POST /api/deliveries`
- **Permissions:** Admin or Operations (`canMutateDeliveryRecords`).
- **Policy Enforcement:** Rejects dates prior to `2024-01-01`. Enforces 3-day window for Operations unless an approved Backdating Request exists.
- **Payload:** Waybill number, delivery date, client name, truck plate, driver ID/name, helper ID(s)/name(s), locations array (`locationName`, `locationAddress`, `dropoffCount`), expenses (itemized for Owned; single subcontractor amount for Subcontracted), general notes.
- **Completeness Calculation:** Evaluates `unknown` expenses to assign `financialState` (`finalized` vs `incomplete`).

### `POST /api/deliveries/import`
- **Permissions:** Admin or Operations (`canImportAndReviewExcel`).
- **Payload:** Staged delivery rows.
- **Behavior:** Auto-registers any unregistered truck plates from available spreadsheet data without requiring manual pre-registration. Identifies Owned vs. Subcontracted entries. Creates delivery and location records.

### `GET, POST /api/deliveries/backdating-tickets`
- **Endpoint:** Delivery Backdating Requests queue (rolling 3-working-day window).
- **GET:** Requires `deliveries:edit` (hidden from view-only roles and Finance). Lists pending, approved, and rejected requests.
- **POST (`action: "create"`):** Operations (`deliveries:edit`) submits a backdating request (`waybillNumber`, `deliveryDate`, `clientName`, `plateNumber`, `reason`).
- **POST (`action: "decide"`):** Admin (`users:manage`) authorizes decision (`decision: "approve" | "reject"`, optional `decisionNotes`).

---

## 4. Finance Endpoints (`/api/finance/*`)

### `GET /api/finance/expenses`
- **Query Parameters:** `startDate`, `endDate`, `search`, `page`, `pageSize`.
- **Response:** `{ ok: true, items: CompanyExpense[], total, summary: { totalAmount } }`.

### `POST /api/finance/expenses`
- **Permissions:** Admin or Finance (`canManageCompanyExpenses`). Operations and view-only roles are blocked (`403 Forbidden`).
- **Policy Enforcement:** Enforces the rolling **1-working-day** window (`validateFinanceDateWindow`) for non-admin Finance users unless an approved Finance Backdating Ticket exists (`400 FINANCE_DATE_OUTSIDE_WINDOW`).
- **Payload:** `{ amount: number, expenseDate: string, description: string, notes?: string }`.

### `PUT /api/finance/expenses/[id]` & `DELETE /api/finance/expenses/[id]`
- **Permissions:** Admin or Finance (`canManageCompanyExpenses`). `PUT` enforces the rolling **1-working-day** window on both the existing transaction date and the target date for non-admin Finance users. Emits an immutable audit log entry.

### `GET, POST /api/finance/backdating-tickets`
- **Endpoint:** Finance Backdating Requests queue (rolling 1-working-day window).
- **GET:** Requires `finance:manage` (only Admin & Finance).
- **POST (`action: "create"`):** Finance (`finance:manage`, non-admin) submits a request (`expenseDate`, `description`, `referenceNumber?`, `amount?`, `reason`).
- **POST (`action: "decide"`):** Admin (`users:manage`) approves or rejects the request.

### `POST /api/finance/import`
- **Permissions:** Admin or Finance. Ingests normalized rows from the 6-sheet workbook with duplicate review actions (`combine`, `separate`, `exclude`).
