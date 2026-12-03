import assert from "node:assert/strict";
import test from "node:test";

import {
  canManageDrivers,
  type UserRole,
} from "../../lib/auth/rbac.ts";
import {
  getFleetCrew,
  getFleetDrivers,
  registerFleetCrewMember,
  setFleetCrewActive,
  registerFleetDriver,
  updateFleetCrewMember,
  deleteFleetCrewMember,
  resetDynamicFleetCrew,
  resetDynamicFleetDrivers,
} from "./driver-registry.ts";
import {
  correctSmallMockDelivery,
  getAllMockDeliveries,
} from "./small-mock-repository.ts";

test("canManageDrivers authorizes Admin and Operations while denying all View-Only roles", () => {
  assert.equal(canManageDrivers("admin"), true);
  assert.equal(canManageDrivers("operations"), true);

  const viewOnlyRoles: UserRole[] = ["finance", "hr", "secretary", "customer_representative"];
  for (const role of viewOnlyRoles) {
    assert.equal(canManageDrivers(role), false, `${role} must not be allowed to manage drivers`);
  }
});

test("driver registry registers new drivers and normalizes names", () => {
  resetDynamicFleetDrivers();
  const initialCount = getFleetDrivers().length;

  const result = registerFleetDriver({
    fullName: "  Eduardo Santos  ",
    employeeCode: "drv-09",
    contactNumber: "0918-999-8888",
  });

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.driver.fullName, "Eduardo Santos");
    assert.equal(result.driver.employeeCode, "DRV-09");
    assert.equal(result.driver.contactNumber, "0918-999-8888");
    assert.equal(result.driver.assignmentType, "Driver");
    assert.equal(result.driver.isActive, true);
  }

  assert.equal(getFleetDrivers().length, initialCount + 1);

  // Duplicate driver name check
  const duplicate = registerFleetDriver({
    fullName: "eduardo santos",
  });
  assert.equal(duplicate.ok, false);
  if (!duplicate.ok) {
    assert.match(duplicate.error, /already exists/i);
  }

  // Name too short validation
  const tooShort = registerFleetDriver({
    fullName: "A",
  });
  assert.equal(tooShort.ok, false);
  if (!tooShort.ok) {
    assert.match(tooShort.error, /at least 2 characters/i);
  }

  resetDynamicFleetDrivers();
});

test("correctSmallMockDelivery correctly updates driver and helper names on a delivery", () => {
  const deliveries = getAllMockDeliveries();
  const target = deliveries[0];
  assert.ok(target, "At least one mock delivery exists");

  const originalDriver = target.driverName;
  const version = target.record.version;

  const result = correctSmallMockDelivery({
    deliveryId: target.record.id,
    expectedVersion: version,
    changes: {
      driverName: "Ramon Valenzuela",
      helperName: "Mark Dalisay",
    },
    reason: "Correction: assigned relief driver and helper",
  });

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.record.driverName, "Ramon Valenzuela");
    assert.equal(result.record.helperName, "Mark Dalisay");
    assert.equal(result.version, version + 1);
  }

  // Verify driver was registered into fleet drivers
  const found = getFleetDrivers().find((d) => d.fullName === "Ramon Valenzuela");
  assert.ok(found, "Newly assigned driver should be registered in fleet drivers");

  // Revert back
  correctSmallMockDelivery({
    deliveryId: target.record.id,
    expectedVersion: version + 1,
    changes: {
      driverName: originalDriver,
    },
    reason: "Revert test change",
  });

  resetDynamicFleetDrivers();
});

test("registerFleetCrewMember registers helpers with HLP- prefix and Helper assignmentType", () => {
  resetDynamicFleetCrew();

  // Register a new helper
  const result = registerFleetCrewMember({
    fullName: "Darwin Alcantara",
    assignmentType: "Helper",
    contactNumber: "0919-555-1234",
  });

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.crewMember.fullName, "Darwin Alcantara");
    assert.equal(result.crewMember.assignmentType, "Helper");
    assert.equal(result.crewMember.employeeCode.startsWith("HLP-"), true);
    assert.equal(result.crewMember.contactNumber, "0919-555-1234");
    assert.equal(result.crewMember.isActive, true);
  }

  // Verify it appears in getFleetCrew
  const updatedCrew = getFleetCrew();
  const foundHelper = updatedCrew.find((c) => c.fullName === "Darwin Alcantara");
  assert.ok(foundHelper, "New helper must be in fleet crew");
  assert.equal(foundHelper.assignmentType, "Helper");

  resetDynamicFleetCrew();
});

test("crew members can be deactivated and excluded from active delivery choices", () => {
  resetDynamicFleetCrew();
  const created = registerFleetCrewMember({
    fullName: "Test Helper",
    assignmentType: "Helper",
  });
  assert.equal(created.ok, true);
  const helper = created.ok ? created.crewMember : null;
  assert.ok(helper);

  const deactivated = setFleetCrewActive(helper.id, false);
  assert.equal(deactivated.ok, true);
  assert.equal(getFleetCrew().find((member) => member.id === helper.id)?.isActive, false);
  assert.equal(getFleetDrivers().some((member) => member.id === helper.id), false);

  const reactivated = setFleetCrewActive(helper.id, true);
  assert.equal(reactivated.ok, true);
  assert.equal(getFleetDrivers().some((member) => member.id === helper.id), true);
  resetDynamicFleetCrew();
});

test("updateFleetCrewMember modifies crew member details and validates input", () => {
  resetDynamicFleetCrew();
  const reg1 = registerFleetCrewMember({
    fullName: "Mateo Dela Vega",
    assignmentType: "Driver",
  });
  const reg2 = registerFleetCrewMember({
    fullName: "Nico Serrano",
    assignmentType: "Driver",
  });
  assert.equal(reg1.ok, true);
  assert.equal(reg2.ok, true);
  const target = reg1.ok ? reg1.crewMember : null;
  assert.ok(target);

  // Successful update of name and contact number
  const updated = updateFleetCrewMember(target.id, {
    fullName: "Mateo Dela Vega Jr.",
    contactNumber: "0917-111-2222",
  });
  assert.equal(updated.ok, true);
  if (updated.ok) {
    assert.equal(updated.crewMember.fullName, "Mateo Dela Vega Jr.");
    assert.equal(updated.crewMember.contactNumber, "0917-111-2222");
    assert.equal(updated.crewMember.assignmentType, "Driver");
  }

  // Duplicate name rejection
  const dupResult = updateFleetCrewMember(target.id, {
    fullName: "Nico Serrano",
  });
  assert.equal(dupResult.ok, false);
  if (!dupResult.ok) {
    assert.match(dupResult.error, /already exists/i);
  }

  // Name too short rejection
  const shortResult = updateFleetCrewMember(target.id, {
    fullName: "M",
  });
  assert.equal(shortResult.ok, false);
  if (!shortResult.ok) {
    assert.match(shortResult.error, /at least 2 characters/i);
  }

  resetDynamicFleetCrew();
});

test("deleteFleetCrewMember removes crew member from active registry", () => {
  resetDynamicFleetCrew();
  const created = registerFleetCrewMember({
    fullName: "Test Delete Helper",
    assignmentType: "Helper",
  });
  assert.equal(created.ok, true);
  const helper = created.ok ? created.crewMember : null;
  assert.ok(helper);

  const initialCount = getFleetCrew().length;
  const deleted = deleteFleetCrewMember(helper.id);
  assert.equal(deleted.ok, true);

  const remaining = getFleetCrew();
  assert.equal(remaining.length, initialCount - 1);
  assert.equal(remaining.some((c) => c.id === helper.id), false);

  // Deleting non-existent crew returns error
  const invalidDelete = deleteFleetCrewMember("non-existent-id");
  assert.equal(invalidDelete.ok, false);

  resetDynamicFleetCrew();
});

test("a crew member assigned to deliveries cannot be deleted; the API says to deactivate instead", async () => {
  const { readFileSync } = await import("node:fs");
  const route = readFileSync(new URL("../../app/api/drivers/route.ts", import.meta.url), "utf8");
  const del = route.slice(route.indexOf("export async function DELETE"));
  assert.match(del, /driver_id\.eq\.\$\{id\},helper_id\.eq\.\$\{id\},helper2_id\.eq\.\$\{id\}/);
  assert.match(del, /crewInUseResponseBody\(assignedTrips \?\? 0\), \{ status: 409 \}/);
  // the foreign key error must be handled before the missing-table fallback, which would report success
  assert.ok(del.indexOf('error.code === "23503"') > 0);
  assert.ok(del.indexOf('error.code === "23503"') < del.indexOf('error.message.includes("schema cache")'));
  assert.match(route, /CREW_ASSIGNED_TO_DELIVERIES/);
  assert.match(route, /Deactivate them instead/);
});
