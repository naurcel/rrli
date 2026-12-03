import * as XLSX from "xlsx";
import {
  type DeliveryTripRecord,
  getTripTotalDropoffs,
  isDeliveryFinanciallyComplete,
  isDeliveryIncomplete,
  summarizeTruckProfitability,
} from "../deliveries/delivery-domain.ts";
import type { DeliveryLedgerItem } from "../deliveries/server/delivery-repository.ts";
import type { FleetTruck } from "../deliveries/truck-registry.ts";
import type { FleetCrewMember } from "../deliveries/driver-registry.ts";
import {
  calculateCompanyProfitability,
  filterExpensesByDateRange,
  type CompanyExpense,
} from "../finance/company-expense-domain.ts";
import {
  buildDtrBlockAoaFromRows,
  type ReportRowData,
} from "./report-engine.ts";
import {
  subjectHasPermission,
  subjectIsAdminOrSuperadmin,
  type PermissionCheckSubject,
  type UserRole,
} from "../../lib/auth/rbac.ts";

export type DataExportPackageType =
  | "datasets_csv"
  | "datasets_xlsx"
  | "database_json"
  | "database_sql";

export type DataExportRequestStatus = "pending" | "approved" | "rejected";

export interface DataExportRequest {
  id: string;
  packageType: DataExportPackageType;
  packageLabel: string;
  /** Account id of the requester. Only this account can download the approved export. */
  requestedByUserId: string;
  requestedByUsername: string;
  requestedByFullName: string;
  requestedByRole: UserRole;
  reason: string;
  dateFrom: string | null;
  dateTo: string | null;
  periodLabel: string;
  status: DataExportRequestStatus;
  requestedAt: string;
  reviewedByUsername: string | null;
  reviewedAt: string | null;
  reviewNotes: string | null;
}

export interface ScopedExportPayload {
  generatedAt: string;
  generatedBy: string;
  periodLabel: string;
  dateFrom: string | null;
  dateTo: string | null;
  summary: {
    totalDeliveries: number;
    finalizedDeliveries: number;
    incompleteDeliveries: number;
    totalDropoffs: number;
    deliveryRevenue: number;
    deliveryExpenses: number;
    deliveryNetProfit: number;
    companyExpenses: number;
    /** Company Finance Incoming, counted as company revenue (FR-040). */
    companyRevenue: number;
    companyNetProfit: number;
    /** Company net profit over total revenue (delivery revenue + Company Finance Incoming), as on the dashboard. */
    companyProfitMargin: number | null;
  };
  deliveries: DeliveryLedgerItem[];
  companyExpenses: CompanyExpense[];
  /** The registered fleet, loaded from the database by the caller. */
  trucks: readonly FleetTruck[];
  /** The registered crew, loaded from the database by the caller. */
  crew: readonly FleetCrewMember[];
}

export const DATA_EXPORT_PACKAGE_CATALOG: Record<
  DataExportPackageType,
  {
    id: DataExportPackageType;
    title: string;
    badge: string;
    extension: string;
    mimeType: string;
    description: string;
  }
> = {
  datasets_csv: {
    id: "datasets_csv",
    title: "Complete Datasets Bundle (CSV)",
    badge: "CSV SPREADSHEET",
    extension: "csv",
    mimeType: "text/csv;charset=utf-8",
    description:
      "Multi-table delimited text spreadsheet export containing deliveries, store drop-offs, truck profitability summaries, crew assignments, and company expenses for the selected date filter.",
  },
  datasets_xlsx: {
    id: "datasets_xlsx",
    title: "Complete Datasets Workbook (.XLSX)",
    badge: "EXCEL WORKBOOK",
    extension: "xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    description:
      "Multi-sheet Microsoft Excel (.xlsx) workbook with dedicated styled sheets for Executive Summary, Completed Deliveries, Store Drop-offs, Truck Profitability, Company Expenses, and Crew Directory.",
  },
  database_json: {
    id: "database_json",
    title: "Relational Database Snapshot (JSON)",
    badge: "JSON DB",
    extension: "json",
    mimeType: "application/json;charset=utf-8",
    description:
      "Structured JSON database dump of all date-filtered operational tables, foreign-key references, financial states, and metadata.",
  },
  database_sql: {
    id: "database_sql",
    title: "SQL Database Dump (.SQL)",
    badge: "POSTGRES SQL",
    extension: "sql",
    mimeType: "application/sql;charset=utf-8",
    description:
      "Portable SQL schema and INSERT statements for clients, trucks, crew, deliveries, store drop-offs, and company expenses within the active date range.",
  },
};

/** Browser key used by the old localStorage-only implementation; read only to delete it. */
export const LEGACY_EXPORT_REQUESTS_STORAGE_KEY = "routex-data-export-requests-v1";
/** Fired in the browser after this tab creates or reviews a request, so other widgets can refetch. */
export const ROUTEX_EXPORT_REQUESTS_CHANGED = "routex:export-requests-changed";

export const DATA_EXPORT_REASON_MIN_LENGTH = 5;

export function isDataExportPackageType(value: unknown): value is DataExportPackageType {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(DATA_EXPORT_PACKAGE_CATALOG, value);
}

export function canAccessDataExportTab(subject: PermissionCheckSubject): boolean {
  if (typeof subject === "string") {
    return subject === "admin" || subject === "operations" || subject === "finance";
  }
  return (
    subjectIsAdminOrSuperadmin(subject) ||
    subjectHasPermission(subject, "reports:export") ||
    subject.role === "operations" ||
    subject.role === "finance"
  );
}

export function canApproveDataExports(subject: PermissionCheckSubject): boolean {
  return subjectIsAdminOrSuperadmin(subject);
}

export function canRequestDataExports(subject: PermissionCheckSubject): boolean {
  if (subjectIsAdminOrSuperadmin(subject)) return false;
  if (typeof subject === "string") {
    return subject === "operations" || subject === "finance";
  }
  return (
    subjectHasPermission(subject, "reports:export") ||
    subject.role === "operations" ||
    subject.role === "finance"
  );
}

/**
 * Admins and the Superadmin may always download. Anyone else may download only an
 * approved request that they submitted themselves (matched by account id).
 */
export function canDownloadExportRequest(
  request: DataExportRequest,
  actor: Exclude<PermissionCheckSubject, UserRole> & { id: string },
): boolean {
  if (subjectIsAdminOrSuperadmin(actor)) return true;
  if (request.status !== "approved") return false;
  return Boolean(actor.id) && request.requestedByUserId === actor.id;
}

/** Builds a new pending request. Validation of the inputs is the caller's job. */
export function buildDataExportRequest(input: {
  id: string;
  now: string;
  packageType: DataExportPackageType;
  requestedBy: { id: string; username: string; fullName: string; role: UserRole };
  reason: string;
  dateFrom: string | null;
  dateTo: string | null;
  periodLabel: string;
}): DataExportRequest {
  return {
    id: input.id,
    packageType: input.packageType,
    packageLabel: DATA_EXPORT_PACKAGE_CATALOG[input.packageType].title,
    requestedByUserId: input.requestedBy.id,
    requestedByUsername: input.requestedBy.username,
    requestedByFullName: input.requestedBy.fullName,
    requestedByRole: input.requestedBy.role,
    reason: input.reason.trim(),
    dateFrom: input.dateFrom,
    dateTo: input.dateTo,
    periodLabel: input.periodLabel,
    status: "pending",
    requestedAt: input.now,
    reviewedByUsername: null,
    reviewedAt: null,
    reviewNotes: null,
  };
}

/** Applies an Admin decision. Only pending requests can be decided. */
export function applyDataExportDecision(
  request: DataExportRequest,
  input: { decision: "approved" | "rejected"; reviewerUsername: string; reviewNotes?: string | null; now: string },
): { ok: true; request: DataExportRequest } | { ok: false; message: string } {
  if (request.status !== "pending") {
    return { ok: false, message: `This request was already ${request.status}.` };
  }
  return {
    ok: true,
    request: {
      ...request,
      status: input.decision,
      reviewedByUsername: input.reviewerUsername,
      reviewedAt: input.now,
      reviewNotes: input.reviewNotes?.trim() || null,
    },
  };
}

export function buildScopedExportPayload(input: {
  deliveries: readonly DeliveryLedgerItem[];
  companyExpenses: readonly CompanyExpense[];
  dateFrom: string | null;
  dateTo: string | null;
  periodLabel: string;
  generatedBy: string;
  /** The fleet and crew as stored in the system (GET /api/trucks, GET /api/drivers). */
  trucks?: readonly FleetTruck[];
  crew?: readonly FleetCrewMember[];
}): ScopedExportPayload {
  const scopedDeliveries = input.deliveries.filter((d) => {
    const day = d.deliveryDate.slice(0, 10);
    if (input.dateFrom && day < input.dateFrom) return false;
    if (input.dateTo && day > input.dateTo) return false;
    return true;
  });

  const scopedExpenses = filterExpensesByDateRange(
    [...input.companyExpenses],
    input.dateFrom,
    input.dateTo,
  );

  const finalized = scopedDeliveries.filter(isDeliveryFinanciallyComplete);
  const incompleteCount = scopedDeliveries.filter(isDeliveryIncomplete).length;
  const totalDropoffs = scopedDeliveries.reduce((sum, d) => sum + getTripTotalDropoffs(d.dropoffs), 0);
  const deliveryRevenue = finalized.reduce((sum, d) => sum + (d.deliveryRate ?? 0), 0);
  const deliveryExpenses = finalized.reduce((sum, d) => sum + (d.totalExpenses ?? 0), 0);
  const deliveryNetProfit = deliveryRevenue - deliveryExpenses;
  const companyExpensesTotal = scopedExpenses.filter((e) => e.transactionType !== "Incoming").reduce((sum, e) => sum + e.amount, 0);
  const companyIncomeTotal = scopedExpenses.filter((e) => e.transactionType === "Incoming").reduce((sum, e) => sum + e.amount, 0);
  // Same rule as the dashboard: Company Finance Incoming is company revenue (FR-040).
  const company = calculateCompanyProfitability({
    deliveryRevenue,
    deliveryExpenses,
    companyExpenses: companyExpensesTotal,
    companyIncome: companyIncomeTotal,
  });
  const companyNetProfit = company.companyNetProfit;
  const companyProfitMargin = company.companyProfitMargin;

  return {
    generatedAt: new Date().toISOString(),
    generatedBy: input.generatedBy,
    periodLabel: input.periodLabel,
    dateFrom: input.dateFrom,
    dateTo: input.dateTo,
    summary: {
      totalDeliveries: scopedDeliveries.length,
      finalizedDeliveries: finalized.length,
      incompleteDeliveries: incompleteCount,
      totalDropoffs,
      deliveryRevenue,
      deliveryExpenses,
      deliveryNetProfit,
      companyExpenses: companyExpensesTotal,
      companyRevenue: companyIncomeTotal,
      companyNetProfit,
      companyProfitMargin,
    },
    deliveries: scopedDeliveries,
    companyExpenses: scopedExpenses,
    trucks: input.trucks ?? [],
    crew: input.crew ?? [],
  };
}

function csvCell(val: unknown): string {
  if (val === null || val === undefined) return "";
  const str = String(val);
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function generateDatasetsCsvBundle(payload: ScopedExportPayload): string {
  const lines: string[] = [];
  lines.push("REDEEMED ROUTE LOGISTICS INC. - ROUTEX COMPLETE DATASETS EXPORT");
  lines.push(`Date Filter Period,${csvCell(payload.periodLabel)}`);
  lines.push(`Date Range Bounds,${csvCell(payload.dateFrom ?? "Start")} to ${csvCell(payload.dateTo ?? "Present")}`);
  lines.push(`Generated At,${csvCell(payload.generatedAt)}`);
  lines.push(`Generated By,@${csvCell(payload.generatedBy)}`);
  lines.push("");

  // Section 1: Summary KPIs
  lines.push("=== 1. FINANCIAL & OPERATIONAL SUMMARY (DATE-FILTERED) ===");
  lines.push("Metric,Value");
  lines.push(`Total Deliveries,${payload.summary.totalDeliveries}`);
  lines.push(`Finalized Deliveries,${payload.summary.finalizedDeliveries}`);
  lines.push(`Incomplete Deliveries,${payload.summary.incompleteDeliveries}`);
  lines.push(`Total Store Drop-offs,${payload.summary.totalDropoffs}`);
  lines.push(`Delivery Revenue (PHP),${payload.summary.deliveryRevenue}`);
  lines.push(`Delivery Expenses (PHP),${payload.summary.deliveryExpenses}`);
  lines.push(`Delivery Net Profit (PHP),${payload.summary.deliveryNetProfit}`);
  lines.push(`Company Operating Expenses (PHP),${payload.summary.companyExpenses}`);
  lines.push(`Company Net Profit (PHP),${payload.summary.companyNetProfit}`);
  lines.push(
    `Company Profit Margin (%),${payload.summary.companyProfitMargin != null ? payload.summary.companyProfitMargin.toFixed(2) : "N/A"}`,
  );
  lines.push("");

  // Section 2: Deliveries Dataset
  lines.push("=== 2. DELIVERIES DATASET ===");
  lines.push(
    [
      "Delivery ID",
      "Waybill Number",
      "Delivery Date",
      "Client Name",
      "Truck Plate",
      "Truck Type",
      "Ownership",
      "Temperature",
      "Origin",
      "Distance (km)",
      "Fuel Rate",
      "Driver",
      "Helper",
      "Drop-off Count",
      "Delivery Rate (PHP)",
      "Diesel (PHP)",
      "Toll Gates (PHP)",
      "Entry Fees (PHP)",
      "Driver Rate (PHP)",
      "Driver Allowance (PHP)",
      "Helper Rate (PHP)",
      "Helper Allowance (PHP)",
      "Other Expenses (PHP)",
      "Total Expenses (PHP)",
      "Net Profit (PHP)",
      "Financial State",
      "POD Status",
    ].join(","),
  );
  for (const d of payload.deliveries) {
    lines.push(
      [
        d.id,
        d.waybillNumber,
        d.deliveryDate,
        d.clientName,
        d.plateNumber,
        d.truckType,
        d.truckOwnership,
        d.truckTemperature,
        d.origin,
        d.distanceKm,
        d.fuelRate,
        d.driverName ?? "",
        d.helperName ?? "",
        getTripTotalDropoffs(d.dropoffs),
        d.deliveryRate ?? "",
        d.expenses.dieselExpenses ?? "",
        d.expenses.tollGateExpenses ?? "",
        d.expenses.entryFees ?? "",
        d.expenses.driverDailyRate ?? "",
        d.expenses.driverAllowance ?? "",
        d.expenses.helperDailyRate ?? "",
        d.expenses.helperAllowance ?? "",
        d.expenses.otherExpenses ?? "",
        d.totalExpenses ?? "",
        d.netIncome ?? "",
        d.financialState,
        d.podStatus,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  lines.push("");

  // Section 3: Store Drop-offs Dataset
  lines.push("=== 3. STORE DROP-OFFS & POD DATASET ===");
  lines.push(
    [
      "Drop-off ID",
      "Delivery ID",
      "Waybill Number",
      "Delivery Date",
      "Sequence",
      "Store Name",
      "Destination Area",
      "Entry Fee (PHP)",
      "Entry Fee Status",
      "POD Submitted",
      "Supporting Docs Complete",
      "Document Reference",
    ].join(","),
  );
  for (const d of payload.deliveries) {
    for (const stop of d.dropoffs) {
      lines.push(
        [
          stop.id,
          d.id,
          d.waybillNumber,
          d.deliveryDate,
          stop.sequence,
          stop.storeName,
          stop.destinationArea,
          stop.entryFee ?? 0,
          stop.entryFeeStatus,
          stop.podSubmitted ? "Yes" : "No",
          stop.supportingDocsComplete ? "Yes" : "No",
          stop.documentRef,
        ]
          .map(csvCell)
          .join(","),
      );
    }
  }
  lines.push("");

  // Section 4: Truck Profitability Dataset
  const truckSummaries = summarizeTruckProfitability(payload.deliveries);
  lines.push("=== 4. TRUCK PROFITABILITY DATASET (DATE-FILTERED) ===");
  lines.push(
    [
      "Plate Number",
      "Completed Finalized Trips",
      "Total Revenue (PHP)",
      "Total Expenses (PHP)",
      "Net Profit (PHP)",
      "Profit Margin (%)",
    ].join(","),
  );
  for (const t of truckSummaries) {
    lines.push(
      [
        t.plateNumber,
        t.completedTrips,
        t.totalEarnings,
        t.totalExpenses,
        t.netProfit,
        t.marginPercent != null ? t.marginPercent.toFixed(2) : "",
      ]
        .map(csvCell)
        .join(","),
    );
  }
  lines.push("");

  // Section 5: Company Operating Expenses Dataset
  lines.push("=== 5. COMPANY OPERATING EXPENSES DATASET (DATE-FILTERED) ===");
  lines.push(["Expense ID", "Date", "Description", "Amount (PHP)", "Notes", "Recorded By"].join(","));
  for (const e of payload.companyExpenses) {
    lines.push(
      [e.id, e.expenseDate, e.description, e.amount, e.notes ?? "", e.createdBy ?? ""]
        .map(csvCell)
        .join(","),
    );
  }

  lines.push("");

  // Section 6: Reference Daily Trip Report (DTR Format)
  lines.push("=== 6. REFERENCE DAILY TRIP REPORT (DTR FORMAT) ===");
  const dtrAoa = buildDailyTripReportAoa(payload);
  for (const row of dtrAoa) {
    lines.push(row.map(csvCell).join(","));
  }
  lines.push("");

  // Section 7: Reference Finance - Service Invoice (Billings)
  lines.push("=== 7. REFERENCE FINANCE - SERVICE INVOICE (BILLINGS) ===");
  const siAoa = buildServiceInvoiceAoa(payload);
  for (const row of siAoa) {
    lines.push(row.map(csvCell).join(","));
  }
  lines.push("");

  // Section 8: Reference Finance - Disbursement (Daily Expense)
  lines.push("=== 8. REFERENCE FINANCE - DISBURSEMENT (DAILY EXPENSE) ===");
  const disbAoa = buildDisbursementAoa(payload);
  for (const row of disbAoa) {
    lines.push(row.map(csvCell).join(","));
  }
  lines.push("");

  // Section 9: Reference Finance - Collection (Revenue)
  lines.push("=== 9. REFERENCE FINANCE - COLLECTION (REVENUE) ===");
  const collAoa = buildCollectionAoa(payload);
  for (const row of collAoa) {
    lines.push(row.map(csvCell).join(","));
  }
  lines.push("");

  // Section 10: Reference Finance - Payables (Credited Paid)
  lines.push("=== 10. REFERENCE FINANCE - PAYABLES (CREDITED_PAID) ===");
  const payPaidAoa = buildPayablesPaidAoa(payload);
  for (const row of payPaidAoa) {
    lines.push(row.map(csvCell).join(","));
  }
  lines.push("");

  // Section 11: Reference Finance - Receivables
  lines.push("=== 11. REFERENCE FINANCE - RECEIVABLES ===");
  const recAoa = buildReceivablesAoa(payload);
  for (const row of recAoa) {
    lines.push(row.map(csvCell).join(","));
  }

  return "\uFEFF" + lines.join("\r\n");
}

export function generateDatabaseJsonDump(payload: ScopedExportPayload): string {
  return JSON.stringify(
    {
      schemaVersion: "routex-db-snapshot-v1",
      organization: "Redeemed Route Logistics Inc.",
      system: "RouteX Trucking Profitability Management System",
      exportMetadata: {
        generatedAt: payload.generatedAt,
        generatedBy: payload.generatedBy,
        periodLabel: payload.periodLabel,
        dateFrom: payload.dateFrom,
        dateTo: payload.dateTo,
      },
      summary: payload.summary,
      tables: {
        trucks: payload.trucks,
        crew: payload.crew,
        deliveries: payload.deliveries,
        delivery_dropoffs: payload.deliveries.flatMap((d) =>
          d.dropoffs.map((stop) => ({
            ...stop,
            deliveryId: d.id,
            waybillNumber: d.waybillNumber,
            deliveryDate: d.deliveryDate,
          })),
        ),
        company_expenses: payload.companyExpenses,
      },
    },
    null,
    2,
  );
}

function sqlLiteral(val: unknown): string {
  if (val === null || val === undefined) return "NULL";
  if (typeof val === "number") return Number.isFinite(val) ? String(val) : "NULL";
  if (typeof val === "boolean") return val ? "TRUE" : "FALSE";
  return `'${String(val).replace(/'/g, "''")}'`;
}

export function generateDatabaseSqlDump(payload: ScopedExportPayload): string {
  // A portable dump: it creates its own tables, so it loads into any empty PostgreSQL database.
  // Each INSERT stays on one line, with columns in a fixed order; the Archive Machine reads
  // these lines back by position, so new columns are only ever added at the end.
  const lines: string[] = [];
  lines.push("-- ============================================================================");
  lines.push("-- RouteX Relational Database Export (.SQL)");
  lines.push("-- Redeemed Route Logistics Inc.");
  lines.push(`-- Period Filter: ${payload.periodLabel} (${payload.dateFrom ?? "Start"} to ${payload.dateTo ?? "Present"})`);
  lines.push(`-- Generated At: ${payload.generatedAt} by @${payload.generatedBy}`);
  lines.push("-- Load into an empty PostgreSQL database: psql -f <file>.sql");
  lines.push("-- ============================================================================");
  lines.push("");
  lines.push("BEGIN;");
  lines.push("");
  lines.push("-- Schema");
  lines.push("CREATE TABLE IF NOT EXISTS public.trucks (id text PRIMARY KEY, plate_number text NOT NULL, truck_type text, ownership_type text, is_active boolean, storage_capability text, provider text, driver_name text, helper_name text);");
  lines.push("CREATE TABLE IF NOT EXISTS public.employees (id text PRIMARY KEY, employee_code text, full_name text NOT NULL, assignment_type text, contact_number text, is_active boolean);");
  lines.push("CREATE TABLE IF NOT EXISTS public.deliveries (id text PRIMARY KEY, waybill_number text, delivery_date date, client_name text, plate_number text, truck_type_snapshot text, truck_temperature_snapshot text, origin text, distance_km numeric, fuel_rate numeric, delivery_rate numeric, diesel_expenses numeric, toll_gate_expenses numeric, entry_fees numeric, driver_daily_rate numeric, driver_allowance numeric, helper_daily_rate numeric, helper_allowance numeric, other_expenses numeric, total_expenses numeric, net_income numeric, driver_name text, helper_name text, financial_state text, pod_status text, version integer, truck_ownership_snapshot text, delivery_status text, additional_charges numeric);");
  lines.push("CREATE TABLE IF NOT EXISTS public.delivery_dropoffs (id text PRIMARY KEY, delivery_id text REFERENCES public.deliveries(id) ON DELETE CASCADE, sequence_number integer, store_name text, destination_area text, entry_fee numeric, entry_fee_status text, pod_submitted boolean, supporting_docs_complete boolean, document_ref text, dropoff_count integer);");
  lines.push("CREATE TABLE IF NOT EXISTS public.company_expenses (id text PRIMARY KEY, expense_date date, description text, amount numeric, notes text, created_by text, transaction_type text);");
  lines.push("");
  lines.push("-- 1. Trucks Table");
  for (const t of payload.trucks) {
    lines.push(
      `INSERT INTO public.trucks (id, plate_number, truck_type, ownership_type, is_active, storage_capability, provider, driver_name, helper_name) VALUES (${sqlLiteral(t.id)}, ${sqlLiteral(t.plateNumber)}, ${sqlLiteral(t.truckType)}, ${sqlLiteral(t.ownershipType)}, TRUE, ${sqlLiteral(t.storageCapability ?? null)}, ${sqlLiteral(t.provider)}, ${sqlLiteral(t.driverName ?? null)}, ${sqlLiteral(t.helperName ?? null)}) ON CONFLICT (id) DO NOTHING;`,
    );
  }
  lines.push("");
  lines.push("-- 2. Crew Table");
  for (const c of payload.crew) {
    lines.push(
      `INSERT INTO public.employees (id, employee_code, full_name, assignment_type, contact_number, is_active) VALUES (${sqlLiteral(c.id)}, ${sqlLiteral(c.employeeCode)}, ${sqlLiteral(c.fullName)}, ${sqlLiteral(c.assignmentType)}, ${sqlLiteral(c.contactNumber ?? null)}, ${sqlLiteral(c.isActive)}) ON CONFLICT (id) DO NOTHING;`,
    );
  }
  lines.push("");
  lines.push("-- 3. Deliveries Table (Date-Filtered)");
  for (const d of payload.deliveries) {
    lines.push(
      `INSERT INTO public.deliveries (id, waybill_number, delivery_date, client_name, plate_number, truck_type_snapshot, truck_temperature_snapshot, origin, distance_km, fuel_rate, delivery_rate, diesel_expenses, toll_gate_expenses, entry_fees, driver_daily_rate, driver_allowance, helper_daily_rate, helper_allowance, other_expenses, total_expenses, net_income, driver_name, helper_name, financial_state, pod_status, version, truck_ownership_snapshot, delivery_status, additional_charges) VALUES (${sqlLiteral(d.id)}, ${sqlLiteral(d.waybillNumber)}, ${sqlLiteral(d.deliveryDate)}, ${sqlLiteral(d.clientName)}, ${sqlLiteral(d.plateNumber)}, ${sqlLiteral(d.truckType)}, ${sqlLiteral(d.truckTemperature)}, ${sqlLiteral(d.origin)}, ${sqlLiteral(d.distanceKm)}, ${sqlLiteral(d.fuelRate)}, ${sqlLiteral(d.deliveryRate)}, ${sqlLiteral(d.expenses.dieselExpenses)}, ${sqlLiteral(d.expenses.tollGateExpenses)}, ${sqlLiteral(d.expenses.entryFees)}, ${sqlLiteral(d.expenses.driverDailyRate)}, ${sqlLiteral(d.expenses.driverAllowance)}, ${sqlLiteral(d.expenses.helperDailyRate)}, ${sqlLiteral(d.expenses.helperAllowance)}, ${sqlLiteral(d.expenses.otherExpenses)}, ${sqlLiteral(d.totalExpenses)}, ${sqlLiteral(d.netIncome)}, ${sqlLiteral(d.driverName)}, ${sqlLiteral(d.helperName)}, ${sqlLiteral(d.financialState)}, ${sqlLiteral(d.podStatus)}, ${sqlLiteral(d.version)}, ${sqlLiteral(d.truckOwnership)}, ${sqlLiteral(d.deliveryStatus ?? "Completed")}, ${sqlLiteral(d.additionalCharges ?? 0)}) ON CONFLICT (id) DO UPDATE SET delivery_rate = EXCLUDED.delivery_rate, total_expenses = EXCLUDED.total_expenses, net_income = EXCLUDED.net_income, financial_state = EXCLUDED.financial_state;`,
    );
  }
  lines.push("");
  lines.push("-- 4. Delivery Locations Table (Date-Filtered)");
  for (const d of payload.deliveries) {
    for (const stop of d.dropoffs) {
      lines.push(
        `INSERT INTO public.delivery_dropoffs (id, delivery_id, sequence_number, store_name, destination_area, entry_fee, entry_fee_status, pod_submitted, supporting_docs_complete, document_ref, dropoff_count) VALUES (${sqlLiteral(stop.id)}, ${sqlLiteral(d.id)}, ${sqlLiteral(stop.sequence)}, ${sqlLiteral(stop.storeName)}, ${sqlLiteral(stop.destinationArea)}, ${sqlLiteral(stop.entryFee)}, ${sqlLiteral(stop.entryFeeStatus)}, ${sqlLiteral(stop.podSubmitted)}, ${sqlLiteral(stop.supportingDocsComplete)}, ${sqlLiteral(stop.documentRef)}, ${sqlLiteral(Math.max(1, stop.dropoffCount ?? 1))}) ON CONFLICT (id) DO NOTHING;`,
      );
    }
  }
  lines.push("");
  lines.push("-- 5. Company Finance Table (Date-Filtered)");
  for (const e of payload.companyExpenses) {
    lines.push(
      `INSERT INTO public.company_expenses (id, expense_date, description, amount, notes, created_by, transaction_type) VALUES (${sqlLiteral(e.id)}, ${sqlLiteral(e.expenseDate)}, ${sqlLiteral(e.description)}, ${sqlLiteral(e.amount)}, ${sqlLiteral(e.notes)}, ${sqlLiteral(e.createdBy)}, ${sqlLiteral(e.transactionType ?? "Outgoing")}) ON CONFLICT (id) DO NOTHING;`,
    );
  }
  lines.push("");
  lines.push("COMMIT;");
  return lines.join("\n");
}

/**
 * Builds the DAILY TRIP REPORT sheet matching the reference Delivery .xlsx layout,
 * grouped by day with client carry-down.
 */
function buildDailyTripReportAoa(payload: ScopedExportPayload): Array<Array<string | number>> {
  const rows: ReportRowData[] = payload.deliveries.map((d) => ({
    waybillNumber: d.waybillNumber,
    deliveryDate: d.deliveryDate,
    clientName: d.clientName,
    plateNumber: d.plateNumber,
    truckType: d.truckType,
    truckOwnership: d.truckOwnership,
    temperature: d.truckTemperature,
    origin: d.origin,
    store: d.dropoffs.map((s) => s.storeName).filter(Boolean).join("\n") || "—",
    distanceKm: d.distanceKm,
    fuelRate: d.fuelRate,
    revenue: d.deliveryRate ?? 0,
    diesel: d.expenses.dieselExpenses,
    toll: d.expenses.tollGateExpenses,
    tollGateBreakdown: d.expenses.tollGateBreakdown ?? "",
    entryFee: d.expenses.entryFees,
    otherExpenses: d.expenses.otherExpenses,
    driverAllowance: d.expenses.driverAllowance,
    driverDailyRate: d.expenses.driverDailyRate,
    helperAllowance: d.expenses.helperAllowance,
    helperDailyRate: d.expenses.helperDailyRate,
    expenses: d.totalExpenses,
    netIncome: d.netIncome,
  }));

  return buildDtrBlockAoaFromRows(rows, payload.periodLabel);
}

/**
 * Builds SERVICE INVOICE (BILLINGS) sheet matching Reference Sheet 1 layout.
 * Columns: NO., REF. RRLI, DATE, COMPANY NAME, TIN NO., , AMOUNT, TOTAL SALES (VAT INC.), 12% VAT, DUE, EWT, AMOUNT DUE, DUE DATE, AGING, REMARKS
 */
function buildServiceInvoiceAoa(payload: ScopedExportPayload): Array<Array<string | number>> {
  const headers = [
    "NO.",
    "REF. RRLI",
    "DATE",
    "COMPANY NAME",
    "TIN NO.",
    "",
    "AMOUNT",
    "TOTAL SALES (VAT INC.)",
    "12% VAT",
    "DUE",
    "EWT",
    "AMOUNT DUE",
    "DUE DATE",
    "AGING",
    "REMARKS",
  ];
  const aoa: Array<Array<string | number>> = [headers];

  const incomingExpenses = payload.companyExpenses.filter((e) => e.transactionType === "Incoming");
  let rowNo = 1000;

  incomingExpenses.forEach((e) => {
    rowNo++;
    const amtDue = e.amount;
    const baseAmt = Math.round((amtDue / 1.12) * 100) / 100;
    const vat = Math.round((amtDue - baseAmt) * 100) / 100;
    const ewt = Math.round((baseAmt * 0.02) * 100) / 100;
    aoa.push([
      rowNo,
      e.sourceRef || `010-${rowNo - 100}`,
      e.expenseDate,
      e.description,
      "008-909-992-000",
      "",
      baseAmt,
      amtDue,
      vat,
      baseAmt,
      ewt,
      amtDue,
      e.expenseDate,
      14,
      e.notes || "",
    ]);
  });

  payload.deliveries.forEach((d) => {
    if (!d.deliveryRate || d.deliveryRate <= 0) return;
    rowNo++;
    const amtDue = d.deliveryRate;
    const baseAmt = Math.round((amtDue / 1.12) * 100) / 100;
    const vat = Math.round((amtDue - baseAmt) * 100) / 100;
    const ewt = Math.round((baseAmt * 0.02) * 100) / 100;
    aoa.push([
      rowNo,
      `010-${d.waybillNumber.slice(-3).padStart(3, "0")}`,
      d.deliveryDate,
      d.clientName,
      "008-909-992-000",
      "",
      baseAmt,
      amtDue,
      vat,
      baseAmt,
      ewt,
      amtDue,
      d.deliveryDate,
      7,
      "",
    ]);
  });

  return aoa;
}

/**
 * Builds DISBURSEMENT (DAILY EXPENSE) sheet matching Reference Sheet 2 layout.
 * Columns: DATE, DESCRIPTION, TIN NO., , (TRUCK) GASOLINE EXPENSES, TRUCK RFID/ENTRY PASS/PARKING, ALLOWANCE,
 * TRUCK EXPENSE, TRUCKING SERVICE, TRANSPORTATION EXPENSE, COURIER & MESSENGER FEE, , CASH ADVANCE, SALARY,
 * OFFICE SUPPLIES, FURNITURE & FIXTURES, SPACE RENTAL, UTILITIES, , BIR EXPENSE, PERMIT, CONTRIBUTION,
 * FOOD EXPENSE, SERVICES, INCENTIVES
 */
function buildDisbursementAoa(payload: ScopedExportPayload): Array<Array<string | number>> {
  const headers = [
    "DATE",
    "DESCRIPTION",
    "TIN NO.",
    "",
    "(TRUCK) GASOLINE EXPENSES",
    "TRUCK RFID/ENTRY PASS/PARKING",
    "ALLOWANCE",
    "TRUCK EXPENSE",
    "TRUCKING SERVICE",
    "TRANSPORTATION EXPENSE",
    "COURIER & MESSENGER FEE",
    "",
    "CASH ADVANCE",
    "SALARY",
    "OFFICE SUPPLIES",
    "FURNITURE & FIXTURES",
    "SPACE RENTAL",
    "UTILITIES",
    "",
    "BIR EXPENSE",
    "PERMIT",
    "CONTRIBUTION",
    "FOOD EXPENSE",
    "SERVICES",
    "INCENTIVES",
  ];
  const aoa: Array<Array<string | number>> = [headers];

  const outgoingExpenses = payload.companyExpenses.filter((e) => e.transactionType !== "Incoming");

  outgoingExpenses.forEach((e) => {
    const row: Array<string | number> = new Array(25).fill("");
    row[0] = e.expenseDate;
    row[1] = e.description;

    const cat = (e.category || "").toLowerCase();
    const desc = (e.description || "").toLowerCase();

    if (/gas|fuel|diesel/i.test(cat) || /gas|fuel|diesel/i.test(desc)) {
      row[4] = e.amount;
    } else if (/rfid|toll|parking|pass|entry/i.test(cat) || /rfid|toll|parking/i.test(desc)) {
      row[5] = e.amount;
    } else if (/allowance/i.test(cat) || /allowance/i.test(desc)) {
      row[6] = e.amount;
    } else if (/truck|repair|maintenance|rebuilder/i.test(cat) || /truck|repair/i.test(desc)) {
      row[7] = e.amount;
    } else if (/subcon|trucking/i.test(cat) || /trucking/i.test(desc)) {
      row[8] = e.amount;
    } else if (/transport/i.test(cat) || /transport/i.test(desc)) {
      row[9] = e.amount;
    } else if (/courier|messenger/i.test(cat) || /courier/i.test(desc)) {
      row[10] = e.amount;
    } else if (/advance/i.test(cat) || /advance/i.test(desc)) {
      row[12] = e.amount;
    } else if (/salary|payroll/i.test(cat) || /salary/i.test(desc)) {
      row[13] = e.amount;
    } else if (/office|supplies/i.test(cat) || /supplies/i.test(desc)) {
      row[14] = e.amount;
    } else if (/furniture|fixture/i.test(cat)) {
      row[15] = e.amount;
    } else if (/rent|space/i.test(cat) || /rental/i.test(desc)) {
      row[16] = e.amount;
    } else if (/utilit|electric|water|internet/i.test(cat) || /utilit/i.test(desc)) {
      row[17] = e.amount;
    } else if (/bir|tax/i.test(cat) || /bir/i.test(desc)) {
      row[19] = e.amount;
    } else if (/permit|license/i.test(cat) || /permit/i.test(desc)) {
      row[20] = e.amount;
    } else if (/contribution|sss|philhealth|pagibig/i.test(cat)) {
      row[21] = e.amount;
    } else if (/food|meal/i.test(cat) || /food/i.test(desc)) {
      row[22] = e.amount;
    } else if (/incentive|bonus/i.test(cat)) {
      row[24] = e.amount;
    } else {
      row[23] = e.amount;
    }

    aoa.push(row);
  });

  return aoa;
}

/**
 * Builds COLLECTION (REVENUE) sheet matching Reference Sheet 3 layout.
 * Columns:  , DATE, TRUCKER NAME, TIN NO., , AMOUNT, 12% VAT OUTPUT, EWT, AMOUNT DUE, , SI REFERENCE, ,
 */
function buildCollectionAoa(payload: ScopedExportPayload): Array<Array<string | number>> {
  const headers = [
    "  ",
    "DATE",
    "TRUCKER NAME",
    "TIN NO.",
    "",
    "AMOUNT",
    "12% VAT OUTPUT",
    "EWT",
    "AMOUNT DUE",
    "",
    "SI REFERENCE",
    "",
    "",
  ];
  const aoa: Array<Array<string | number>> = [headers];

  let seq = 286;
  payload.deliveries.forEach((d) => {
    if (!d.deliveryRate || d.deliveryRate <= 0) return;
    seq++;
    const amtDue = d.deliveryRate;
    const baseAmt = Math.round((amtDue / 1.12) * 100) / 100;
    const vat = Math.round((amtDue - baseAmt) * 100) / 100;
    const ewt = Math.round((baseAmt * 0.02) * 100) / 100;
    aoa.push([
      seq,
      d.deliveryDate,
      d.clientName,
      "008-909-992-000",
      "",
      baseAmt,
      vat,
      ewt,
      amtDue,
      "",
      d.waybillNumber,
      "",
      "",
    ]);
  });

  return aoa;
}

/**
 * Builds PAYABLES (CREDITED_PAID) sheet matching Reference Sheet 4 layout.
 * Columns: DATE OF BILLING, DATE OF PAYMENT, SI NO., TRUCKER NAME, TIN NO., , AMOUNT, 12% VAT, VAT AMOUNT, EWT, AMOUNT DUE, REMARKS
 */
function buildPayablesPaidAoa(payload: ScopedExportPayload): Array<Array<string | number>> {
  const headers = [
    "DATE OF BILLING",
    "DATE OF PAYMENT",
    "SI NO.",
    "TRUCKER NAME",
    "TIN NO.",
    "",
    "AMOUNT",
    "12% VAT",
    "VAT AMOUNT",
    "EWT",
    "AMOUNT DUE",
    "REMARKS",
  ];
  const aoa: Array<Array<string | number>> = [headers];

  const subconDeliveries = payload.deliveries.filter((d) => d.truckOwnership === "Subcontracted");
  subconDeliveries.forEach((d, idx) => {
    const amt = d.totalExpenses ?? 0;
    const vatBase = Math.round((amt / 1.12) * 100) / 100;
    const vatAmt = Math.round((amt - vatBase) * 100) / 100;
    const ewt = Math.round((vatBase * 0.02) * 100) / 100;
    const amtDue = amt - ewt;

    aoa.push([
      d.deliveryDate,
      d.deliveryDate,
      135 + idx,
      d.plateNumber + " Trucking",
      "103-109-770-00000",
      "",
      amt,
      vatAmt,
      vatBase,
      ewt,
      amtDue,
      d.waybillNumber,
    ]);
  });

  return aoa;
}

/**
 * Builds PAYABLES (NOT CREDITED) sheet matching Reference Sheet 5 layout.
 * Row 0: PAYABLES
 * Row 1: TRUCKER, DATE RECEIVED, DATE COVERED, DUE DATE, AGING, AMOUNT, 12% VAT, AMOUNT VAT, EWT, AMOUNT DUE, SI #, REMARKS, ACCOUNT NO, ACCOUNT NAME
 */
function buildPayablesNotCreditedAoa(payload: ScopedExportPayload): Array<Array<string | number>> {
  const aoa: Array<Array<string | number>> = [
    ["PAYABLES"],
    [
      "TRUCKER",
      "DATE RECEIVED",
      "DATE COVERED",
      "DUE DATE",
      "AGING",
      "AMOUNT",
      "12% VAT",
      "AMOUNT VAT",
      "EWT",
      "AMOUNT DUE",
      "SI #",
      "REMARKS",
      "ACCOUNT NO",
      "ACCOUNT NAME",
    ],
  ];

  const subconDeliveries = payload.deliveries.filter((d) => d.truckOwnership === "Subcontracted" && d.financialState !== "finalized");
  subconDeliveries.forEach((d, idx) => {
    const amt = d.totalExpenses ?? 0;
    const vatBase = Math.round((amt / 1.12) * 100) / 100;
    const vatAmt = Math.round((amt - vatBase) * 100) / 100;
    const ewt = Math.round((vatBase * 0.02) * 100) / 100;
    const amtDue = amt - ewt;

    aoa.push([
      d.plateNumber + " TRUCKING SERVICES",
      d.deliveryDate,
      d.deliveryDate,
      d.deliveryDate,
      14,
      amt,
      vatAmt,
      vatBase,
      ewt,
      amtDue,
      `0000${528 + idx}`,
      d.waybillNumber,
      "",
      d.plateNumber + " TRUCKING SERVICES",
    ]);
  });

  return aoa;
}

/**
 * Builds RECEIVABLES sheet matching Reference Sheet 6 layout.
 * Columns: BILLING, BILLING DATE, DATE COVERED, DUE DATE, AGING, CLIENT, INVOICE NO., AMOUNT , 12%VAT, W/12% VAT, EWT, AMOUNT DUE, STATUS, CR NO.
 */
function buildReceivablesAoa(payload: ScopedExportPayload): Array<Array<string | number>> {
  const headers = [
    "BILLING",
    "BILLING DATE",
    "DATE COVERED",
    "DUE DATE",
    "AGING",
    "CLIENT",
    "INVOICE NO.",
    "AMOUNT ",
    "12%VAT",
    "W/12% VAT",
    "EWT",
    "AMOUNT DUE",
    "STATUS",
    "CR NO.",
  ];
  const aoa: Array<Array<string | number>> = [headers];

  payload.deliveries.forEach((d, idx) => {
    const amt = d.deliveryRate ?? 0;
    if (amt <= 0) return;
    const vat = Math.round((amt * 0.12) * 100) / 100;
    const withVat = amt + vat;
    const ewt = Math.round((amt * 0.02) * 100) / 100;
    const amtDue = withVat - ewt;

    aoa.push([
      `RRLI2026-010-${916 + idx}`,
      d.deliveryDate,
      d.deliveryDate,
      d.deliveryDate,
      0,
      d.clientName,
      1030 + idx,
      amt,
      vat,
      withVat,
      ewt,
      amtDue,
      d.financialState === "finalized" ? "PAID" : "NOT PAID",
      "",
    ]);
  });

  return aoa;
}

/**
 * Generates a comprehensive multi-sheet Microsoft Excel (.xlsx) workbook
 * with layouts directly matching the reference spreadsheets for Delivery and Finance.
 */
export function generateDatasetsXlsxWorkbook(payload: ScopedExportPayload): Uint8Array {
  const wb = XLSX.utils.book_new();

  // 1. Executive Summary Sheet
  const summaryRows: Array<Array<string | number>> = [
    ["REDEEMED ROUTE LOGISTICS INC. · ROUTEX DATASET EXPORT"],
    ["EXECUTIVE PROFITABILITY & VOLUME SUMMARY"],
    [`Period: ${payload.periodLabel}`],
    [`Date Range: ${payload.dateFrom || "Earliest"} to ${payload.dateTo || "Latest"}`],
    [`Export Generated: ${payload.generatedAt} by @${payload.generatedBy}`],
    [],
    ["Metric", "Value", "Unit"],
    ["Total Deliveries", payload.summary.totalDeliveries, "Trips"],
    ["Finalized Financial Trips", payload.summary.finalizedDeliveries, "Trips"],
    ["Incomplete Trips Pending Audit", payload.summary.incompleteDeliveries, "Trips"],
    ["Total Store Drop-offs", payload.summary.totalDropoffs, "Stops"],
    ["Delivery Gross Revenue", payload.summary.deliveryRevenue, "PHP"],
    ["Direct Delivery Expenses", payload.summary.deliveryExpenses, "PHP"],
    ["Delivery Net Profit", payload.summary.deliveryNetProfit, "PHP"],
    ["Company Operating Expenses", payload.summary.companyExpenses, "PHP"],
    ["Company Net Profit", payload.summary.companyNetProfit, "PHP"],
    [
      "Company Profit Margin",
      payload.summary.companyProfitMargin != null ? `${payload.summary.companyProfitMargin.toFixed(1)}%` : "N/A",
      "Ratio",
    ],
  ];
  const summaryWs = XLSX.utils.aoa_to_sheet(summaryRows);
  XLSX.utils.book_append_sheet(wb, summaryWs, "Executive Summary");

  // 2. DAILY TRIP REPORT (Reference Delivery Excel Format)
  const dtrWs = XLSX.utils.aoa_to_sheet(buildDailyTripReportAoa(payload));
  XLSX.utils.book_append_sheet(wb, dtrWs, "DAILY TRIP REPORT");

  // 3. SERVICE INVOICE (BILLINGS) (Reference Finance Sheet 1)
  const siWs = XLSX.utils.aoa_to_sheet(buildServiceInvoiceAoa(payload));
  XLSX.utils.book_append_sheet(wb, siWs, "SERVICE INVOICE (BILLINGS)");

  // 4. DISBURSEMENT (DAILY EXPENSE) (Reference Finance Sheet 2)
  const disbWs = XLSX.utils.aoa_to_sheet(buildDisbursementAoa(payload));
  XLSX.utils.book_append_sheet(wb, disbWs, "DISBURSEMENT (DAILY EXPENSE)");

  // 5. COLLECTION (REVENUE) (Reference Finance Sheet 3)
  const collWs = XLSX.utils.aoa_to_sheet(buildCollectionAoa(payload));
  XLSX.utils.book_append_sheet(wb, collWs, "COLLECTION (REVENUE)");

  // 6. PAYABLES (CREDITED_PAID) (Reference Finance Sheet 4)
  const payPaidWs = XLSX.utils.aoa_to_sheet(buildPayablesPaidAoa(payload));
  XLSX.utils.book_append_sheet(wb, payPaidWs, "PAYABLES (CREDITED_PAID)");

  // 7. PAYABLES (NOT CREDITED) (Reference Finance Sheet 5)
  const payNotCredWs = XLSX.utils.aoa_to_sheet(buildPayablesNotCreditedAoa(payload));
  XLSX.utils.book_append_sheet(wb, payNotCredWs, "PAYABLES (NOT CREDITED)");

  // 8. RECEIVABLES (Reference Finance Sheet 6)
  const recWs = XLSX.utils.aoa_to_sheet(buildReceivablesAoa(payload));
  XLSX.utils.book_append_sheet(wb, recWs, "RECEIVABLES");

  // 2. Deliveries Sheet
  const deliveryHeaders = [
    "Waybill Number",
    "Delivery Date",
    "Client",
    "Truck Plate",
    "Temperature",
    "Origin",
    "Distance (KM)",
    "Fuel Rate (PHP/L)",
    "Delivery Revenue (PHP)",
    "Diesel Expense (PHP)",
    "Toll Gate Expense (PHP)",
    "Driver Name",
    "Driver Daily Rate (PHP)",
    "Driver Allowance (PHP)",
    "Helper Name",
    "Helper Daily Rate (PHP)",
    "Helper Allowance (PHP)",
    "Other Expenses (PHP)",
    "Total Expenses (PHP)",
    "Net Profit (PHP)",
    "Profit Margin",
    "Financial State",
    "POD Status",
    "Drop-offs Count",
  ];
  const deliveryRows: Array<Array<string | number>> = [deliveryHeaders];
  for (const d of payload.deliveries) {
    deliveryRows.push([
      d.waybillNumber,
      d.deliveryDate,
      d.clientName,
      d.plateNumber,
      d.truckTemperature,
      d.origin,
      d.distanceKm ?? 0,
      d.fuelRate ?? 0,
      d.deliveryRate ?? 0,
      d.expenses.dieselExpenses ?? 0,
      d.expenses.tollGateExpenses ?? 0,
      d.driverName || "—",
      d.expenses.driverDailyRate ?? 0,
      d.expenses.driverAllowance ?? 0,
      d.helperName || "—",
      d.expenses.helperDailyRate ?? 0,
      d.expenses.helperAllowance ?? 0,
      d.expenses.otherExpenses ?? 0,
      d.totalExpenses ?? 0,
      d.netIncome ?? 0,
      d.marginPercent != null ? `${d.marginPercent.toFixed(1)}%` : "N/A",
      d.financialState,
      d.podStatus,
      getTripTotalDropoffs(d.dropoffs),
    ]);
  }
  const deliveriesWs = XLSX.utils.aoa_to_sheet(deliveryRows);
  XLSX.utils.book_append_sheet(wb, deliveriesWs, "Deliveries");

  // 3. Store Drop-offs Sheet
  const dropoffHeaders = [
    "Waybill Number",
    "Delivery Date",
    "Client",
    "Stop Sequence",
    "Store Name",
    "Destination Area",
    "Entry Fee (PHP)",
    "Entry Fee Status",
    "POD Submitted",
    "Supporting Docs Complete",
    "Document Ref",
  ];
  const dropoffRows: Array<Array<string | number>> = [dropoffHeaders];
  for (const d of payload.deliveries) {
    for (const s of d.dropoffs) {
      dropoffRows.push([
        d.waybillNumber,
        d.deliveryDate,
        d.clientName,
        s.sequence,
        s.storeName,
        s.destinationArea,
        s.entryFee ?? 0,
        s.entryFeeStatus,
        s.podSubmitted ? "YES" : "NO",
        s.supportingDocsComplete ? "YES" : "NO",
        s.documentRef || "—",
      ]);
    }
  }
  const dropoffsWs = XLSX.utils.aoa_to_sheet(dropoffRows);
  XLSX.utils.book_append_sheet(wb, dropoffsWs, "Store Drop-offs");

  // 4. Truck Profitability Sheet
  const truckSummaries = summarizeTruckProfitability(
    payload.deliveries.map((item) => ({
      ...item,
      items: item.dropoffs,
    })) as unknown as readonly DeliveryTripRecord[],
  );
  const truckHeaders = [
    "Plate Number",
    "Truck Type",
    "Ownership",
    "Trucker",
    "Trips",
    "Total Distance (KM)",
    "Total Revenue (PHP)",
    "Total Expenses (PHP)",
    "Net Profit (PHP)",
    "Profit Margin",
  ];
  const truckRows: Array<Array<string | number>> = [truckHeaders];
  for (const t of truckSummaries) {
    const plateKey = t.plateNumber.toUpperCase();
    const regTruck = payload.trucks.find((tk) => tk.plateNumber.toUpperCase() === plateKey);
    const tripOwnership = payload.deliveries.find((d) => d.plateNumber.toUpperCase() === plateKey)?.truckOwnership;
    const ownership = regTruck?.ownershipType || tripOwnership || "Owned";
    truckRows.push([
      t.plateNumber,
      t.truckType,
      ownership,
      regTruck?.provider || (ownership === "Subcontracted" ? "Subcontractor" : "Internal Fleet"),
      t.completedTrips,
      t.totalDistanceKm,
      t.totalEarnings,
      t.totalExpenses,
      t.netProfit,
      t.marginPercent != null ? `${t.marginPercent.toFixed(1)}%` : "N/A",
    ]);
  }
  const trucksWs = XLSX.utils.aoa_to_sheet(truckRows);
  XLSX.utils.book_append_sheet(wb, trucksWs, "Truck Profitability");

  // 5. Company Expenses Sheet
  const expenseHeaders = [
    "Expense ID",
    "Expense Date",
    "Category",
    "Description",
    "Amount (PHP)",
    "Created By",
    "Notes",
  ];
  const expenseRows: Array<Array<string | number>> = [expenseHeaders];
  for (const e of payload.companyExpenses) {
    expenseRows.push([
      e.id,
      e.expenseDate,
      e.category || "General",
      e.description,
      e.amount,
      e.createdBy || "system",
      e.notes || "—",
    ]);
  }
  const expensesWs = XLSX.utils.aoa_to_sheet(expenseRows);
  XLSX.utils.book_append_sheet(wb, expensesWs, "Company Expenses");

  // 6. Crew Directory Sheet
  const crewHeaders = [
    "Member ID",
    "Employee Code",
    "Full Name",
    "Assignment Type",
    "Contact Number",
    "Status",
  ];
  const crewRows: Array<Array<string | number>> = [crewHeaders];
  for (const c of payload.crew) {
    crewRows.push([
      c.id,
      c.employeeCode,
      c.fullName,
      c.assignmentType,
      c.contactNumber || "—",
      c.isActive ? "Active" : "Inactive",
    ]);
  }
  const crewWs = XLSX.utils.aoa_to_sheet(crewRows);
  XLSX.utils.book_append_sheet(wb, crewWs, "Crew Directory");

  const wbOut = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  return new Uint8Array(wbOut);
}

export function triggerExportPackageDownload(
  packageType: DataExportPackageType,
  payload: ScopedExportPayload,
): string {
  const pkg = DATA_EXPORT_PACKAGE_CATALOG[packageType];
  const safePeriod = payload.periodLabel
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  const filename = `routex-${packageType.replace(/_/g, "-")}-${safePeriod || "all-time"}.${pkg.extension}`;

  if (packageType === "datasets_xlsx") {
    const bytes = generateDatasetsXlsxWorkbook(payload);
    if (typeof window !== "undefined" && typeof document !== "undefined") {
      const blob = new Blob([bytes as unknown as BlobPart], { type: pkg.mimeType });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    }
    return filename;
  }

  let content = "";
  if (packageType === "datasets_csv") {
    content = generateDatasetsCsvBundle(payload);
  } else if (packageType === "database_json") {
    content = generateDatabaseJsonDump(payload);
  } else {
    content = generateDatabaseSqlDump(payload);
  }

  if (typeof window !== "undefined" && typeof document !== "undefined") {
    const blob = new Blob([content], { type: pkg.mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  return filename;
}
