import assert from "node:assert/strict";
import test from "node:test";

import {
  buildDeliveryTripRecord,
  getDeliveryIncompleteIssues,
  isDeliveryFinanciallyComplete,
  isDeliveryIncomplete,
  summarizeTruckProfitability,
} from "./delivery-domain.ts";
import { parseDeliveryListQuery } from "./delivery-query.ts";
import {
  listSmallMockDeliveryRecords,
  correctSmallMockDelivery,
} from "./small-mock-repository.ts";

test("incomplete delivery detection rules: required core items vs optional supporting docs", () => {
  // Base complete delivery
  const completeTrip = buildDeliveryTripRecord({
    id: "test-trip-complete",
    waybillNumber: "WB-TEST-COMPLETE",
    deliveryDate: "2026-11-01",
    clientName: "Test Client",
    plateNumber: "ABC 1234",
    truckType: "6-Wheeler",
    truckTemperature: "4°C",
    origin: "Laguna Hub",
    distanceKm: 50,
    fuelRate: 85,
    deliveryRate: 10000,
    expenses: {
      dieselExpenses: 2000,
      tollGateExpenses: 500,
      tollGateBreakdown: "NLEX round trip",
      driverDailyRate: 800,
      driverAllowance: 200,
      helperDailyRate: 600,
      helperAllowance: 200,
      otherExpenses: 100,
    },
    dropoffs: [
      {
        id: "dropoff-1",
        sequence: 1,
        storeName: "SM Megamall",
        destinationArea: "Mandaluyong",
        entryFee: 150,
        podSubmitted: true,
        supportingDocsComplete: false, // Optional!
        documentRef: "POD-001.pdf",
      },
    ],
    supportingDocuments: [], // Optional!
  });

  // Supporting docs being absent or incomplete must NOT make delivery incomplete
  assert.equal(isDeliveryIncomplete(completeTrip), false);
  assert.equal(isDeliveryFinanciallyComplete(completeTrip), true);
  assert.deepEqual(getDeliveryIncompleteIssues(completeTrip), []);

  // 1. Strict POD Rule: Absence of POD makes delivery incomplete and excludes it from calculations
  const pendingPodTrip: typeof completeTrip = {
    ...completeTrip,
    id: "test-trip-pending-pod",
    dropoffs: [
      {
        ...completeTrip.dropoffs[0],
        podSubmitted: false,
        documentRef: "Pending upload",
      },
    ],
  };
  assert.equal(isDeliveryIncomplete(pendingPodTrip), true, "Missing POD must flag delivery as incomplete");
  assert.equal(isDeliveryFinanciallyComplete(pendingPodTrip), false, "Incomplete deliveries (including missing POD) must be excluded from calculations");
  const podIssues = getDeliveryIncompleteIssues(pendingPodTrip);
  assert.equal(podIssues.some((issue) => issue.toLowerCase().includes("pod")), true);

  // 2. Unknown expense makes delivery incomplete AND financially incomplete
  const unknownExpenseTrip: typeof completeTrip = {
    ...completeTrip,
    id: "test-trip-unknown-expense",
    financialState: "incomplete",
    expenses: {
      ...completeTrip.expenses,
      tollGateExpenses: null,
    },
    expenseStates: {
      ...completeTrip.expenseStates,
      tollGateExpenses: "unknown",
    },
  };
  assert.equal(isDeliveryIncomplete(unknownExpenseTrip), true);
  assert.equal(isDeliveryFinanciallyComplete(unknownExpenseTrip), false, "Unknown tolls must make finances incomplete");
  const expIssues = getDeliveryIncompleteIssues(unknownExpenseTrip);
  assert.ok(expIssues.some((issue) => issue.toLowerCase().includes("toll") || issue.toLowerCase().includes("unknown")));

  // 3. Missing revenue makes delivery incomplete AND financially incomplete
  const missingRevenueTrip: typeof completeTrip = {
    ...completeTrip,
    id: "test-trip-missing-revenue",
    deliveryRate: 0,
  };
  assert.equal(isDeliveryIncomplete(missingRevenueTrip), true);
  assert.equal(isDeliveryFinanciallyComplete(missingRevenueTrip), false);

  // 4. Missing driver makes delivery incomplete
  const missingDriverTrip = {
    ...completeTrip,
    id: "test-trip-missing-driver",
    driverName: "",
  } as unknown as typeof completeTrip;
  assert.equal(isDeliveryIncomplete(missingDriverTrip), true);
});

test("financial inclusion rule: only financially complete deliveries are included in calculation totals", () => {
  // Query finalized financials vs incomplete
  const parsedFinalized = parseDeliveryListQuery(new URLSearchParams("financialState=finalized&pageSize=10"));
  assert.ok(parsedFinalized.ok);
  const finalizedResult = listSmallMockDeliveryRecords(parsedFinalized.value);
  assert.ok(finalizedResult.items.every(isDeliveryFinanciallyComplete), "All items must be financially complete");

  // Query operational status
  const parsedCompleted = parseDeliveryListQuery(new URLSearchParams("status=completed&pageSize=10"));
  assert.ok(parsedCompleted.ok);
  const completedResult = listSmallMockDeliveryRecords(parsedCompleted.value);
  assert.ok(completedResult.items.every((d) => !isDeliveryIncomplete(d)), "Completed status must have all required details");

  const parsedIncomplete = parseDeliveryListQuery(new URLSearchParams("status=incomplete&pageSize=10"));
  assert.ok(parsedIncomplete.ok);
  const incompleteResult = listSmallMockDeliveryRecords(parsedIncomplete.value);
  assert.ok(incompleteResult.items.every(isDeliveryIncomplete), "Incomplete status must have missing details");
});

test("editing incomplete delivery: filling missing fields automatically resolves to financially complete", () => {
  const allTrips = listSmallMockDeliveryRecords({ pageSize: 50 }).items;
  const incompleteTrip = allTrips.find((t) => t.waybillNumber === "WB-261102");
  assert.ok(incompleteTrip, "There must be an incomplete trip in mock data");

  assert.equal(isDeliveryFinanciallyComplete(incompleteTrip), false);
  assert.equal(isDeliveryIncomplete(incompleteTrip), true);

  // Fill up the incomplete field (WB-261102 has unknown toll receipts)
  const result = correctSmallMockDelivery({
    deliveryId: incompleteTrip.id,
    expectedVersion: incompleteTrip.version,
    changes: {
      expenses: {
        tollGateExpenses: 850,
      },
      expenseStates: {
        tollGateExpenses: "confirmed",
      },
      financialState: "finalized",
    },
    reason: "Submitted missing CALAX toll receipts",
  });

  assert.equal(result.ok, true);
  const updatedTrip = listSmallMockDeliveryRecords({ pageSize: 50 }).items.find((t) => t.id === incompleteTrip.id);
  assert.ok(updatedTrip);
  assert.equal(updatedTrip.expenses.tollGateExpenses, 850);
  assert.equal(updatedTrip.expenseStates.tollGateExpenses, "confirmed");
  assert.equal(updatedTrip.financialState, "finalized");
  assert.deepEqual(updatedTrip.financialIntegrityIssues, []);
  assert.equal(isDeliveryIncomplete(updatedTrip), false, "Delivery must no longer be incomplete");
  assert.equal(isDeliveryFinanciallyComplete(updatedTrip), true, "Delivery must now be financially complete");
});

function buildTwoLocationTrip(overrides: { dieselUnknown?: boolean } = {}) {
  return buildDeliveryTripRecord({
    expenseStates: overrides.dieselUnknown ? { dieselExpenses: "unknown" } : undefined,
    id: "test-trip-two-locations",
    waybillNumber: "WB-TEST-TWO-LOC",
    deliveryDate: "2026-11-02",
    clientName: "Test Client",
    plateNumber: "ABC 1234",
    truckType: "6-Wheeler",
    truckTemperature: "4°C",
    origin: "Laguna Hub",
    distanceKm: 50,
    fuelRate: 85,
    deliveryRate: 12000,
    expenses: {
      dieselExpenses: overrides.dieselUnknown ? null : 2000,
      tollGateExpenses: 500,
      tollGateBreakdown: "NLEX round trip",
      driverDailyRate: 800,
      driverAllowance: 200,
      helperDailyRate: 600,
      helperAllowance: 200,
      otherExpenses: 100,
    },
    dropoffs: [
      { id: "loc-1", sequence: 1, storeName: "Store A", destinationArea: "Pasig", entryFee: 100, podSubmitted: true, supportingDocsComplete: false, documentRef: "POD-A.pdf" },
      { id: "loc-2", sequence: 2, storeName: "Store B", destinationArea: "Makati", entryFee: 100, podSubmitted: true, supportingDocsComplete: false, documentRef: "POD-B.pdf" },
    ],
  });
}

test("every Location needs its own POD before the delivery is complete", () => {
  const trip = buildTwoLocationTrip();
  assert.equal(isDeliveryIncomplete(trip), false);
  assert.equal(isDeliveryFinanciallyComplete(trip), true);

  const oneMissing = {
    ...trip,
    dropoffs: [trip.dropoffs[0], { ...trip.dropoffs[1], podSubmitted: false }],
  };
  assert.equal(isDeliveryIncomplete(oneMissing), true, "A POD on one Location does not cover the others");
  assert.equal(isDeliveryFinanciallyComplete(oneMissing), false);
});

test("cancelled trips count in financial totals with their recorded amounts (owner decision 2026-12-04)", () => {
  const trip = buildTwoLocationTrip();
  const cancelled = {
    ...trip,
    deliveryStatus: "Cancelled",
    dropoffs: trip.dropoffs.map((d) => ({ ...d, podSubmitted: false })),
  } as typeof trip;
  assert.deepEqual(getDeliveryIncompleteIssues(cancelled), [], "Cancelled trips are not flagged incomplete");
  assert.equal(isDeliveryFinanciallyComplete(cancelled), true, "A cancelled trip needs no POD to count");

  const zeroRevenue = { ...cancelled, deliveryRate: 0, netIncome: -(trip.totalExpenses ?? 0) } as typeof trip;
  assert.equal(isDeliveryFinanciallyComplete(zeroRevenue), true, "A cancelled trip may have no revenue; its expenses still count");

  const unknownAmount = { ...cancelled, totalExpenses: null, netIncome: null } as typeof trip;
  assert.equal(isDeliveryFinanciallyComplete(unknownAmount), false, "Unknown is never zero, even for a cancelled trip");

  const truckTotals = summarizeTruckProfitability([cancelled, trip]);
  assert.equal(truckTotals.length, 1);
  assert.equal(truckTotals[0].completedTrips, 2, "The cancelled trip counts alongside the finalized one");
  assert.equal(truckTotals[0].totalExpenses, (trip.totalExpenses ?? 0) * 2);
});

test("an unknown diesel amount makes the delivery incomplete like any other amount", () => {
  const unknownDiesel = buildTwoLocationTrip({ dieselUnknown: true });
  assert.equal(isDeliveryIncomplete(unknownDiesel), true, "Unknown diesel must flag the delivery incomplete");
  assert.equal(isDeliveryFinanciallyComplete(unknownDiesel), false);
  assert.equal(unknownDiesel.totalExpenses, null, "Unknown diesel is never counted as zero");
  assert.ok(getDeliveryIncompleteIssues(unknownDiesel).includes("Pending diesel expense"));
});

test("FR-019: the database and API accept Cancelled as a delivery status and report a failed change", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const migrationsDir = new URL("../../../supabase/migrations/", import.meta.url);
  const migrations = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
  const lastStatusRule = migrations
    .map((f) => readFileSync(new URL(f, migrationsDir), "utf8"))
    .filter((sql) => sql.includes("deliveries_delivery_status_check"))
    .at(-1);
  assert.ok(lastStatusRule, "a migration must define deliveries_delivery_status_check");
  assert.match(lastStatusRule, /check \(delivery_status in \('Completed', 'Cancelled'\)\)/);

  const route = readFileSync(new URL("../../app/api/deliveries/route.ts", import.meta.url), "utf8");
  assert.match(route, /DELIVERY_STATUS_UPDATE_FAILED/);
  assert.match(route, /nextStatus !== "Completed" && nextStatus !== "Cancelled"/);
});
