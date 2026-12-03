import assert from "node:assert/strict";
import test from "node:test";

import { SMALL_MOCK_COMPANY_EXPENSES } from "../deliveries/small-mock-database.ts";
import { listSmallMockDeliveryRecords } from "../deliveries/small-mock-repository.ts";
import {
  buildScopedExportPayload,
  canAccessDataExportTab,
  canApproveDataExports,
  canDownloadExportRequest,
  canRequestDataExports,
  applyDataExportDecision,
  buildDataExportRequest,
  generateDatabaseJsonDump,
  generateDatabaseSqlDump,
  generateDatasetsCsvBundle,
  generateDatasetsXlsxWorkbook,
} from "./data-export-engine.ts";
import {
  parseArchiveMachineText,
  parseArchiveMachineWorkbook,
} from "../archive/archive-machine.ts";
import {
  clearDataExportRequestsForTesting,
  getDataExportRequest,
  insertDataExportRequest,
  listDataExportRequests,
  saveDataExportDecision,
} from "./server/data-export-request-store.ts";

const allMockDeliveries = listSmallMockDeliveryRecords({ page: 1, pageSize: 100 }).items;

test("buildScopedExportPayload strictly filters deliveries and company expenses by the selected date range", () => {
  const octPayload = buildScopedExportPayload({
    deliveries: allMockDeliveries,
    companyExpenses: SMALL_MOCK_COMPANY_EXPENSES,
    dateFrom: "2026-10-01",
    dateTo: "2026-10-31",
    periodLabel: "Oct 1, 2026 - Oct 31, 2026",
    generatedBy: "admin",
  });

  assert.ok(octPayload.deliveries.length > 0);
  assert.ok(
    octPayload.deliveries.every(
      (d) => d.deliveryDate >= "2026-10-01" && d.deliveryDate <= "2026-10-31",
    ),
  );
  assert.ok(
    octPayload.companyExpenses.every(
      (e) => e.expenseDate >= "2026-10-01" && e.expenseDate <= "2026-10-31",
    ),
  );
  assert.ok(octPayload.summary.companyNetProfit > 0);
});

test("generateDatasetsCsvBundle, generateDatabaseJsonDump, and generateDatabaseSqlDump produce valid date-filtered exports", () => {
  const payload = buildScopedExportPayload({
    deliveries: allMockDeliveries,
    companyExpenses: SMALL_MOCK_COMPANY_EXPENSES,
    dateFrom: "2026-11-01",
    dateTo: "2026-11-30",
    periodLabel: "Nov 1, 2026 - Nov 30, 2026",
    generatedBy: "admin",
  });

  const csv = generateDatasetsCsvBundle(payload);
  assert.ok(csv.includes("ROUTEX COMPLETE DATASETS EXPORT"));
  assert.ok(csv.includes("2. DELIVERIES DATASET"));
  assert.ok(csv.includes("3. STORE DROP-OFFS & POD DATASET"));
  assert.ok(csv.includes("4. TRUCK PROFITABILITY DATASET"));
  assert.ok(csv.includes("5. COMPANY OPERATING EXPENSES DATASET"));

  const jsonDump = JSON.parse(generateDatabaseJsonDump(payload));
  assert.equal(jsonDump.schemaVersion, "routex-db-snapshot-v1");
  assert.equal(jsonDump.exportMetadata.periodLabel, "Nov 1, 2026 - Nov 30, 2026");
  assert.equal(jsonDump.tables.deliveries.length, payload.deliveries.length);

  const sqlDump = generateDatabaseSqlDump(payload);
  assert.ok(sqlDump.includes("INSERT INTO public.deliveries"));
  assert.ok(sqlDump.includes("INSERT INTO public.delivery_dropoffs"));
  assert.ok(sqlDump.includes("INSERT INTO public.company_expenses"));

  const xlsxBytes = generateDatasetsXlsxWorkbook(payload);
  assert.ok(xlsxBytes instanceof Uint8Array);
  assert.ok(xlsxBytes.length > 1000, "Should generate multi-sheet XLSX binary workbook");

  // Round-trip every exported format through the Archive Machine parser
  const jsonArchive = parseArchiveMachineText(generateDatabaseJsonDump(payload), "archive-2026.json");
  assert.equal(jsonArchive.archiveYear, 2026);
  assert.equal(jsonArchive.deliveries.length, payload.deliveries.length);
  assert.equal(jsonArchive.companyExpenses.length, payload.companyExpenses.length);

  const sqlArchive = parseArchiveMachineText(sqlDump, "archive-2026.sql");
  assert.equal(sqlArchive.archiveYear, 2026);
  assert.equal(sqlArchive.deliveries.length, payload.deliveries.length);
  assert.equal(sqlArchive.companyExpenses.length, payload.companyExpenses.length);

  const csvArchive = parseArchiveMachineText(csv, "archive-2026.csv");
  assert.equal(csvArchive.archiveYear, 2026);
  assert.ok(csvArchive.deliveries.length > 0);
  assert.equal(csvArchive.companyExpenses.length, payload.companyExpenses.length);

  const xlsxArchive = parseArchiveMachineWorkbook(xlsxBytes, "archive-2026.xlsx");
  assert.equal(xlsxArchive.archiveYear, 2026);
  assert.ok(xlsxArchive.deliveries.length > 0);
  assert.ok(xlsxArchive.companyExpenses.length > 0);
});

test("enforces Admin-only approval governance for Operations and Finance export requests", () => {
  assert.equal(canAccessDataExportTab("admin"), true);
  assert.equal(canAccessDataExportTab("operations"), true);
  assert.equal(canAccessDataExportTab("finance"), true);
  assert.equal(canAccessDataExportTab("hr"), false);

  assert.equal(canApproveDataExports("admin"), true);
  assert.equal(canApproveDataExports("operations"), false);
  assert.equal(canApproveDataExports("finance"), false);

  assert.equal(canRequestDataExports("operations"), true);
  assert.equal(canRequestDataExports("finance"), true);
  assert.equal(canRequestDataExports("admin"), false);

  const opsUser = { id: "usr-ops-1", role: "operations" as const };
  const otherOpsUser = { id: "usr-ops-2", role: "operations" as const };
  const financeUser = { id: "usr-fin-1", role: "finance" as const };
  const adminUser = { id: "usr-adm-1", role: "admin" as const };

  const req = buildDataExportRequest({
    id: "exp-req-test-1",
    now: "2026-11-18T08:00:00.000Z",
    packageType: "datasets_xlsx",
    requestedBy: { id: opsUser.id, username: "operations", fullName: "Operations User", role: "operations" },
    reason: "  Offline field verification for November dispatches.  ",
    dateFrom: "2026-11-01",
    dateTo: "2026-11-18",
    periodLabel: "Nov 1, 2026 - Nov 18, 2026",
  });
  assert.equal(req.status, "pending");
  assert.equal(req.requestedByUserId, opsUser.id);
  assert.equal(req.reason, "Offline field verification for November dispatches.");

  // Pending: nobody but an Admin can download
  assert.equal(canDownloadExportRequest(req, opsUser), false);
  assert.equal(canDownloadExportRequest(req, financeUser), false);
  assert.equal(canDownloadExportRequest(req, adminUser), true);

  const approved = applyDataExportDecision(req, {
    decision: "approved",
    reviewerUsername: "admin",
    reviewNotes: "OK",
    now: "2026-11-18T09:00:00.000Z",
  });
  assert.equal(approved.ok, true);
  if (!approved.ok) return;

  // Approved: only the requester (by account id) can download, not others with the same role
  assert.equal(canDownloadExportRequest(approved.request, opsUser), true);
  assert.equal(canDownloadExportRequest(approved.request, otherOpsUser), false);
  assert.equal(canDownloadExportRequest(approved.request, financeUser), false);

  // A decided request cannot be decided again
  const again = applyDataExportDecision(approved.request, {
    decision: "rejected",
    reviewerUsername: "admin",
    now: "2026-11-18T10:00:00.000Z",
  });
  assert.equal(again.ok, false);

});

test("data export request store is shared server-side, scoped per requester, and decides only once", async () => {
  clearDataExportRequestsForTesting();
  const base = {
    packageType: "database_json" as const,
    reason: "Month-end archive",
    dateFrom: "2026-11-01",
    dateTo: "2026-11-30",
    periodLabel: "Nov 2026",
  };
  const a = buildDataExportRequest({ ...base, id: "exp-a", now: "2026-11-30T01:00:00.000Z", requestedBy: { id: "u-ops", username: "operations", fullName: "Ops", role: "operations" } });
  const b = buildDataExportRequest({ ...base, id: "exp-b", now: "2026-11-30T02:00:00.000Z", requestedBy: { id: "u-fin", username: "finance", fullName: "Fin", role: "finance" } });
  await insertDataExportRequest(a);
  await insertDataExportRequest(b);

  // Admin view: everything, newest first. Requester view: only their own.
  assert.deepEqual((await listDataExportRequests()).map((r) => r.id), ["exp-b", "exp-a"]);
  assert.deepEqual((await listDataExportRequests({ requestedByUserId: "u-ops" })).map((r) => r.id), ["exp-a"]);

  const decided = applyDataExportDecision(a, { decision: "approved", reviewerUsername: "admin", now: "2026-11-30T03:00:00.000Z" });
  assert.equal(decided.ok, true);
  if (!decided.ok) return;
  assert.equal(await saveDataExportDecision(decided.request), true);
  // Second save of a decision for the same request is refused (already decided)
  assert.equal(await saveDataExportDecision({ ...decided.request, status: "rejected" }), false);
  assert.equal((await getDataExportRequest("exp-a"))?.status, "approved");
  assert.equal(await getDataExportRequest("missing"), null);
  clearDataExportRequestsForTesting();
});

test("exports use the fleet and crew passed in, and the SQL dump creates its own tables", () => {
  const payload = buildScopedExportPayload({
    deliveries: allMockDeliveries,
    companyExpenses: SMALL_MOCK_COMPANY_EXPENSES,
    dateFrom: "2026-11-01",
    dateTo: "2026-11-30",
    periodLabel: "Nov 2026",
    generatedBy: "admin",
    trucks: [
      { id: "t-1", plateNumber: "CAV 7352", truckType: "4-Wheeler", storageCapability: "Freezer", ownershipType: "Subcontracted", rateBasis: "Trucker Rate", provider: "JRM Trucking Services", driverName: "Romeo Villanueva", helperName: "Ben Cruz" },
    ],
    crew: [{ id: "c-1", employeeCode: "DRV-1", fullName: "Reynaldo Dela Cruz", assignmentType: "Driver", isActive: true }],
  });
  assert.deepEqual(payload.trucks.map((t) => t.plateNumber), ["CAV 7352"]);
  assert.deepEqual(payload.crew.map((c) => c.fullName), ["Reynaldo Dela Cruz"]);

  const sql = generateDatabaseSqlDump(payload);
  for (const table of ["trucks", "employees", "deliveries", "delivery_dropoffs", "company_expenses"]) {
    assert.ok(sql.includes(`CREATE TABLE IF NOT EXISTS public.${table} (`), `missing CREATE TABLE for ${table}`);
  }
  assert.ok(sql.includes("'Romeo Villanueva', 'Ben Cruz') ON CONFLICT"), "subcontractor crew is exported with the truck");
  assert.ok(/INSERT INTO public\.company_expenses \([^)]*transaction_type\)/.test(sql));
  assert.ok(sql.includes("INSERT INTO public.employees"));
});

test("export profit margin divides net profit by delivery revenue plus Company Finance Incoming", () => {
  const payload = buildScopedExportPayload({
    deliveries: allMockDeliveries,
    companyExpenses: SMALL_MOCK_COMPANY_EXPENSES,
    dateFrom: null,
    dateTo: null,
    periodLabel: "All time",
    generatedBy: "admin",
  });
  const { companyNetProfit, deliveryRevenue, companyRevenue, companyProfitMargin } = payload.summary;
  const revenue = deliveryRevenue + companyRevenue;
  if (revenue > 0) {
    assert.ok(companyProfitMargin != null);
    assert.ok(Math.abs(companyProfitMargin - (companyNetProfit / revenue) * 100) < 1e-9);
  } else {
    assert.equal(companyProfitMargin, null);
  }
});
