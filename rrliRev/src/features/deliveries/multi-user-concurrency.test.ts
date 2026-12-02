import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  clearBackdatingTicketsForTesting,
  createBackdatingTicket,
  decideBackdatingTicket,
  listBackdatingTickets,
} from "./delivery-backdating-ticket-store.ts";
import { parseDeliveryImport } from "./delivery-import-parser.ts";
import {
  checkCrewDateAvailability,
  validateDeliveryCrewAssignment,
} from "./driver-registry.ts";
import {
  correctSmallMockDelivery,
  deleteSmallMockDelivery,
  finalizeSmallMockDelivery,
  updateSmallMockPodState,
} from "./small-mock-repository.ts";
import type { DeliveryLedgerItem } from "./server/delivery-repository.ts";

function buildTestDelivery(id: string, waybillNumber: string, version = 1): DeliveryLedgerItem {
  return {
    id,
    waybillNumber,
    deliveryDate: "2026-10-28",
    clientId: "client-1",
    clientName: "Popeyes",
    truckId: "truck-1",
    plateNumber: "NAA 1001",
    truckType: "6-Wheeler",
    truckTemperature: "-18°C",
    origin: "Laguna Hub",
    driverName: "Juan Dela Cruz",
    helperName: "Pedro Santos",
    deliveryStatus: "completed",
    deliveryRate: 18500,
    expenses: {
      dieselExpenses: 2500,
      tollGateExpenses: 800,
      entryFees: 300,
      driverDailyRate: 1100,
      driverAllowance: 300,
      helperDailyRate: 850,
      helperAllowance: 250,
      otherExpenses: 200,
    },
    expenseStates: {
      dieselExpenses: "confirmed",
      tollGateExpenses: "confirmed",
      entryFees: "confirmed",
      driverDailyRate: "confirmed",
      driverAllowance: "confirmed",
      helperDailyRate: "confirmed",
      helperAllowance: "confirmed",
      otherExpenses: "confirmed",
    },
    distanceKm: 120,
    fuelRate: 58,
    podStatus: "Complete",
    dropoffs: [
      {
        id: `${id}-stop-1`,
        stopNumber: 1,
        storeName: "Popeyes - MOA",
        destinationArea: "Pasay",
        dropoffCount: 1,
        entryFee: 300,
        podSubmitted: true,
        supportingDocsComplete: true,
        documentRef: "pod-1.jpg",
        notes: "",
      },
    ],
    financialIntegrityIssues: [],
    financialState: "confirmed",
    version,
  } as unknown as DeliveryLedgerItem;
}

test("Case 1: Optimistic Concurrency Control blocks stale concurrent edits (VERSION_CONFLICT)", () => {
  const deliveryId = `conc-test-${Date.now()}`;
  const initialRecord = buildTestDelivery(deliveryId, `WB-CONC-${Date.now()}`, 1);

  // User A and User B both open the same record at version 1.
  // User A saves a rate correction first with expectedVersion: 1 -> succeeds, version becomes 2.
  const userAResult = correctSmallMockDelivery({
    deliveryId,
    expectedVersion: 1,
    reason: "User A updated contracted delivery rate",
    changes: { deliveryRate: 21000 },
    fallbackRecord: initialRecord,
  });
  assert.equal(userAResult.ok, true);
  if (userAResult.ok) {
    assert.equal(userAResult.version, 2);
    assert.equal(userAResult.record.deliveryRate, 21000);
  }

  // User B submits a stale edit still using expectedVersion: 1 -> blocked with VERSION_CONFLICT.
  const userBStaleResult = correctSmallMockDelivery({
    deliveryId,
    expectedVersion: 1,
    reason: "User B updated diesel expense concurrently",
    changes: { expenses: { dieselExpenses: 3100 } },
  });
  assert.equal(userBStaleResult.ok, false);
  if (!userBStaleResult.ok) {
    assert.match(userBStaleResult.error, /VERSION_CONFLICT/);
  }

  // User B reloads (gets version 2) and retries -> succeeds, version becomes 3.
  const userBRetryResult = correctSmallMockDelivery({
    deliveryId,
    expectedVersion: 2,
    reason: "User B retried diesel expense after refresh",
    changes: { expenses: { dieselExpenses: 3100 } },
  });
  assert.equal(userBRetryResult.ok, true);
  if (userBRetryResult.ok) {
    assert.equal(userBRetryResult.version, 3);
    assert.equal(userBRetryResult.record.expenses.dieselExpenses, 3100);
  }
});

test("Case 2: Concurrent POD update vs Finalize detects VERSION_CONFLICT and missing records", () => {
  const deliveryId = `conc-pod-${Date.now()}`;
  const initialRecord = buildTestDelivery(deliveryId, `WB-POD-${Date.now()}`, 1);

  // Seed record into mock store via first edit at version 1 -> advances to version 2
  const seed = correctSmallMockDelivery({
    deliveryId,
    expectedVersion: 1,
    reason: "Seed concurrent POD test record",
    changes: { otherExpenses: 250 },
    fallbackRecord: initialRecord,
  });
  assert.equal(seed.ok, true);

  // User A updates POD state with expectedVersion: 2 -> advances to version 3
  const podUpdate = updateSmallMockPodState({
    deliveryId,
    dropoffId: `${deliveryId}-stop-1`,
    expectedVersion: 2,
    podSubmitted: true,
    supportingDocsComplete: true,
    documentRef: "pod-verified.jpg",
  });
  assert.equal(podUpdate.ok, true);
  if (podUpdate.ok) {
    assert.equal(podUpdate.version, 3);
  }

  // User B tries to finalize with stale expectedVersion: 2 -> blocked with VERSION_CONFLICT
  const staleFinalize = finalizeSmallMockDelivery({
    deliveryId,
    expectedVersion: 2,
  });
  assert.equal(staleFinalize.ok, false);
  if (!staleFinalize.ok) {
    assert.match(staleFinalize.error, /VERSION_CONFLICT/);
  }

  // Stale delete with expectedVersion: 2 -> blocked with VERSION_CONFLICT
  const staleDelete = deleteSmallMockDelivery(deliveryId, 2);
  assert.equal(staleDelete.ok, false);
  if (!staleDelete.ok) {
    assert.match(staleDelete.error, /VERSION_CONFLICT/);
  }

  // Delete with current expectedVersion: 3 -> succeeds
  const validDelete = deleteSmallMockDelivery(deliveryId, 3);
  assert.equal(validDelete.ok, true);

  // Attempting to finalize a deleted/non-existent record returns DELIVERY_NOT_FOUND
  const missingFinalize = finalizeSmallMockDelivery({
    deliveryId: "non-existent-delivery-id",
    expectedVersion: 1,
  });
  assert.equal(missingFinalize.ok, false);
  if (!missingFinalize.ok) {
    assert.equal(missingFinalize.error, "DELIVERY_NOT_FOUND");
  }
});

test("Case 3: Two users assigning the same crew member on the same date triggers CREW_DATE_CONFLICT", () => {
  const existingDeliveries = [
    {
      id: "trip-1",
      waybillNumber: "WB-7001",
      deliveryDate: "2026-11-15",
      driverName: "Juan Dela Cruz",
      helperName: "Pedro Santos",
      helper2Name: null,
      deliveryStatus: "completed",
    },
  ];

  // User B tries to record a second trip on 2026-11-15 with Juan Dela Cruz
  const conflict = checkCrewDateAvailability({
    employeeName: "Juan Dela Cruz",
    deliveryDate: "2026-11-15",
    deliveries: existingDeliveries,
  });
  assert.equal(conflict.ok, false);
  if (!conflict.ok) {
    assert.match(conflict.message, /already assigned to delivery WB-7001 on 2026-11-15/i);
  }

  // Same trip ID (editing Trip 1 itself) does NOT self-conflict
  const selfEdit = checkCrewDateAvailability({
    employeeName: "Juan Dela Cruz",
    deliveryDate: "2026-11-15",
    currentWaybillOrId: "trip-1",
    deliveries: existingDeliveries,
  });
  assert.equal(selfEdit.ok, true);
});

test("Case 4: Duplicate waybill import detection and concurrent backdating ticket guards", () => {
  // 4a. Batch import flags existing system waybills as duplicates without crashing
  const csv = [
    "Delivery Date,Waybill Number,Client Name,Truck Plate,Driver Name,Delivery Rate",
    "2026-11-01,WB-DUP-001,Popeyes,NAA 1001,Juan Dela Cruz,15000",
    "2026-11-01,WB-NEW-002,Popeyes,NAA 1002,Pedro Santos,16000",
  ].join("\n");

  const parsed = parseDeliveryImport(csv, new Set(["WB-DUP-001"]));
  assert.equal(parsed.duplicateCount, 1);
  assert.equal(parsed.rows.length, 2);
  const dupRow = parsed.rows.find((r) => r.waybillNumber === "WB-DUP-001");
  assert.equal(dupRow?.status, "duplicate");

  // 4b. Concurrent backdating requests for the same waybill are blocked
  clearBackdatingTicketsForTesting();
  const wb = `WB-BD-${Date.now()}`;
  const req1 = createBackdatingTicket({
    waybillNumber: wb,
    deliveryDate: "2026-10-01",
    reason: "Late receipt from provincial branch",
    requestedBy: { id: "u-1", username: "ops.user1", fullName: "Ops User 1", role: "operations" },
  });
  assert.equal(req1.ok, true);

  const req2 = createBackdatingTicket({
    waybillNumber: wb,
    deliveryDate: "2026-10-01",
    reason: "Duplicate submission by second user",
    requestedBy: { id: "u-2", username: "ops.user2", fullName: "Ops User 2", role: "operations" },
  });
  assert.equal(req2.ok, false);
  if (!req2.ok) {
    assert.match(req2.message, /pending backdating request already exists/i);
  }

  // 4c. Concurrent approval/rejection of the same ticket: second admin is rejected
  if (req1.ok) {
    const admin1Approve = decideBackdatingTicket({
      ticketId: req1.ticket.id,
      decision: "approve",
      decidedBy: { id: "a-1", username: "admin.one", fullName: "Admin One" },
    });
    assert.equal(admin1Approve.ok, true);

    const admin2Reject = decideBackdatingTicket({
      ticketId: req1.ticket.id,
      decision: "reject",
      decidedBy: { id: "a-2", username: "admin.two", fullName: "Admin Two" },
    });
    assert.equal(admin2Reject.ok, false);
    if (!admin2Reject.ok) {
      assert.match(admin2Reject.message, /already approved/i);
    }

    const all = listBackdatingTickets();
    const stored = all.find((t) => t.id === req1.ticket.id);
    assert.equal(stored?.status, "approved");
  }
  clearBackdatingTicketsForTesting();
});

test("Case 5: UI surfaces 409 conflict and API errors cleanly to the user", () => {
  const editModalSource = fs.readFileSync(
    path.resolve("src/components/edit-delivery-modal.tsx"),
    "utf8",
  );
  assert.match(editModalSource, /response\.status === 409 \|\| data\.code === "VERSION_CONFLICT"/);
  assert.match(editModalSource, /Version Conflict: This delivery record was modified concurrently by another user\. Your inputs have been preserved\./);

  const apiRouteSource = fs.readFileSync(
    path.resolve("src/app/api/deliveries/route.ts"),
    "utf8",
  );
  assert.match(apiRouteSource, /code:\s*"DUPLICATE_WAYBILL"/);
  assert.match(apiRouteSource, /validateDeliveryCrewAssignment/);
  assert.match(apiRouteSource, /"VERSION_CONFLICT"/);
  assert.match(apiRouteSource, /status:\s*409/);

  const dupCrew = validateDeliveryCrewAssignment({
    driverName: "Juan Dela Cruz",
    helperName: "Juan Dela Cruz",
  });
  assert.equal(dupCrew.ok, false);

  const missingHelper = validateDeliveryCrewAssignment({
    driverName: "Juan Dela Cruz",
    helperName: "",
  });
  assert.equal(missingHelper.ok, false);

  const validCrew = validateDeliveryCrewAssignment({
    driverName: "Juan Dela Cruz",
    helperName: "Pedro Santos",
    helper2Name: "Mario Reyes",
    hasSecondHelper: true,
  });
  assert.equal(validCrew.ok, true);
});
