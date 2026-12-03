/**
 * SRS Appendix D: sample computation (period December 1 to 4, 2026).
 * Every figure the SRS hand-calculates is checked here against the system's own functions.
 */
import assert from "node:assert/strict";
import test from "node:test";

import {
  buildDeliveryTripRecord,
  getDeliveryIncompleteIssues,
  getTripTotalDropoffs,
  isDeliveryFinanciallyComplete,
  isDeliveryIncomplete,
  summarizeTruckProfitability,
} from "../deliveries/delivery-domain.ts";
import { calculateCompanyProfitability } from "../finance/company-expense-domain.ts";
import { processReport } from "./report-engine.ts";
import {
  DEFAULT_PROFITABILITY_TEMPLATE,
  DEFAULT_REVENUE_TEMPLATE,
  DEFAULT_TRIP_LEDGER_TEMPLATE,
} from "./report-template-types.ts";

function location(id: string, dropoffCount: number, entryFee: number | null, podSubmitted: boolean) {
  return {
    id,
    sequence: 1,
    storeName: id,
    destinationArea: "Area",
    dropoffCount,
    entryFee,
    podSubmitted,
    supportingDocsComplete: false,
    documentRef: podSubmitted ? "pod.pdf" : "Pending upload",
  };
}

const crew = { driverAllowance: 400, driverDailyRate: 800, helperAllowance: 250, helperDailyRate: 600, otherExpenses: 0, tollGateBreakdown: "" };
const base = { deliveryDate: "2026-12-02", truckType: "6-Wheeler", truckTemperature: "4°C", origin: "Hub", distanceKm: 10, fuelRate: 0 } as const;

const WB001 = buildDeliveryTripRecord({
  ...base, id: "d1", waybillNumber: "WB-001", clientName: "Client A", plateNumber: "TRK-A", truckOwnership: "Owned", deliveryRate: 12000,
  expenses: { ...crew, dieselExpenses: 2500, tollGateExpenses: 600, driverAllowance: 500, helperAllowance: 300 },
  dropoffs: [location("L1", 3, 150, true), location("L2", 2, 100, true), location("L3", 1, 50, true)],
});
const WB002 = buildDeliveryTripRecord({
  ...base, id: "d2", waybillNumber: "WB-002", clientName: "Client A", plateNumber: "TRK-A", truckOwnership: "Owned", deliveryRate: 8000,
  expenses: { ...crew, dieselExpenses: 1800, tollGateExpenses: 400 },
  dropoffs: [location("L4", 2, 100, true)],
});
const WB003 = buildDeliveryTripRecord({
  ...base, id: "d3", waybillNumber: "WB-003", clientName: "Client B", plateNumber: "TRK-B", truckOwnership: "Owned", deliveryRate: 9500,
  expenses: { ...crew, dieselExpenses: 2000, tollGateExpenses: null },
  expenseStates: { tollGateExpenses: "unknown" },
  dropoffs: [location("L5", 1, 0, true)],
});
const WB004 = buildDeliveryTripRecord({
  ...base, id: "d4", waybillNumber: "WB-004", clientName: "Client B", plateNumber: "TRK-B", truckOwnership: "Owned", deliveryRate: 6500,
  expenses: { ...crew, dieselExpenses: 1500, tollGateExpenses: 300 },
  dropoffs: [location("L6", 2, 100, false)],
});
const SUB = buildDeliveryTripRecord({
  ...base, id: "d5", waybillNumber: "WB-SUBCON-0001", deliveryDate: "2026-12-03", clientName: "Client A", plateNumber: "SUB-1",
  truckOwnership: "Subcontracted", deliveryRate: 7000,
  expenses: { dieselExpenses: null, tollGateExpenses: null, tollGateBreakdown: "", driverAllowance: null, driverDailyRate: null, helperAllowance: null, helperDailyRate: null, otherExpenses: 5200 },
  expenseStates: {
    dieselExpenses: "not_applicable", tollGateExpenses: "not_applicable", driverAllowance: "not_applicable",
    driverDailyRate: "not_applicable", helperAllowance: "not_applicable", helperDailyRate: "not_applicable",
  },
  dropoffs: [{ ...location("L7", 1, null, true), entryFeeStatus: "not_applicable" as const }],
});
const trips = [WB001, WB002, WB003, WB004, SUB];
const company = { incoming: 2000, outgoing: 4500 };

test("Appendix D.3: delivery-level results", () => {
  assert.deepEqual([WB001.totalExpenses, WB001.netIncome, WB001.marginPercent?.toFixed(2)], [5600, 6400, "53.33"]);
  assert.equal(getTripTotalDropoffs(WB001.dropoffs), 6, "Three Locations, six drop-offs");
  assert.equal(WB001.expenses.entryFees, 300, "Entry fees counted once per Location");
  assert.deepEqual([WB002.totalExpenses, WB002.netIncome, WB002.marginPercent?.toFixed(2)], [4350, 3650, "45.63"]);
  assert.deepEqual([SUB.totalExpenses, SUB.netIncome, SUB.marginPercent?.toFixed(2)], [5200, 1800, "25.71"]);

  // Unknown is not zero.
  assert.equal(WB003.totalExpenses, null);
  assert.equal(WB003.netIncome, null);
  assert.equal(WB003.marginPercent, null);
  assert.ok(isDeliveryIncomplete(WB003));

  // Missing POD: all amounts known, still incomplete and out of every total.
  assert.deepEqual([WB004.totalExpenses, WB004.netIncome, WB004.marginPercent?.toFixed(2)], [3950, 2550, "39.23"]);
  assert.ok(isDeliveryIncomplete(WB004));
  assert.ok(getDeliveryIncompleteIssues(WB004).some((issue) => issue.includes("POD")));

  assert.deepEqual(trips.filter(isDeliveryFinanciallyComplete).map((t) => t.waybillNumber), ["WB-001", "WB-002", "WB-SUBCON-0001"]);
});

test("Appendix D.4: totals, truck profitability, and company profitability", () => {
  const trucks = Object.fromEntries(summarizeTruckProfitability(trips).map((t) => [t.plateNumber, t]));
  assert.deepEqual(Object.keys(trucks).sort(), ["SUB-1", "TRK-A"], "TRK-B has no finalized trip");
  assert.deepEqual([trucks["TRK-A"].completedTrips, trucks["TRK-A"].totalEarnings, trucks["TRK-A"].totalExpenses, trucks["TRK-A"].netProfit], [2, 20000, 9950, 10050]);
  assert.equal(trucks["TRK-A"].marginPercent?.toFixed(2), "50.25");
  assert.deepEqual([trucks["SUB-1"].totalEarnings, trucks["SUB-1"].totalExpenses, trucks["SUB-1"].netProfit], [7000, 5200, 1800]);

  const result = calculateCompanyProfitability({ deliveryRevenue: 27000, deliveryExpenses: 15150, companyIncome: 2000, companyExpenses: 4500 });
  assert.equal(result.deliveryNetProfit, 11850);
  assert.equal(result.totalInflow, 29000);
  assert.equal(result.totalOutflow, 19650);
  assert.equal(result.companyNetProfit, 9350);
  assert.equal(result.companyProfitMargin?.toFixed(2), "32.24");
});

test("Appendix D.5: reports reconcile with the dashboard rule", () => {
  const ledger = processReport(trips, DEFAULT_TRIP_LEDGER_TEMPLATE, company);
  assert.equal(ledger.rows.length, 5, "Trip Ledger lists all trips");
  assert.deepEqual(
    ledger.rows.map((row) => `${row.waybillNumber}=${row.financialState}`),
    ["WB-001=Completed", "WB-002=Completed", "WB-003=Incomplete", "WB-004=Incomplete", "WB-SUBCON-0001=Completed"],
  );
  assert.deepEqual([ledger.totals.grossEarnings, ledger.totals.totalExpenses, ledger.totals.netProfit], [27000, 15150, 11850]);
  assert.deepEqual([ledger.totals.totalInflow, ledger.totals.totalOutflow, ledger.totals.companyNetProfit], [29000, 19650, 9350]);

  // The three reports on the Reports page: Profitability (by truck), Client Summary, Trip Ledger.
  for (const template of [DEFAULT_PROFITABILITY_TEMPLATE, DEFAULT_REVENUE_TEMPLATE, DEFAULT_TRIP_LEDGER_TEMPLATE]) {
    const report = processReport(trips, template, company);
    assert.deepEqual([report.totals.grossEarnings, report.totals.totalExpenses, report.totals.netProfit], [27000, 15150, 11850], template.name);
    assert.deepEqual([report.totals.totalInflow, report.totals.totalOutflow, report.totals.companyNetProfit], [29000, 19650, 9350], template.name);
  }

  // Company Finance is never allocated to individual truck rows.
  const profitability = processReport(trips, DEFAULT_PROFITABILITY_TEMPLATE, company);
  assert.equal(profitability.rows.reduce((sum, row) => sum + Number(row.revenue ?? 0), 0), 27000);

  // Client Summary lists only clients with finalized deliveries in the period.
  const clients = processReport(trips, DEFAULT_REVENUE_TEMPLATE, company);
  assert.deepEqual(clients.rows.map((row) => row.clientName), ["Client A"]);
});
