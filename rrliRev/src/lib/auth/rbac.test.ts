import assert from "node:assert/strict";
import test from "node:test";

import {
  canImportAndReviewExcel,
  canManageCompanyExpenses,
  canManageTrucks,
  canManageUsers,
  canMutateDeliveryRecords,
  canVerifyPodDocuments,
  getAccessLevelForRole,
  getAuthorizedNavigationForRole,
  hasPermission,
  USER_ROLES,
  type UserRole,
} from "./rbac.ts";
import {
  createCustomRole,
  deleteCustomRole,
  findCustomRoleById,
  listCustomRoles,
  replaceAllCustomRoles,
  restoreCustomRole,
  updateCustomRole,
} from "./custom-role-store.ts";
import { resolveEffectivePermissions } from "./permission-engine.ts";

test("maps all six canonical roles to the three access levels", () => {
  assert.equal(getAccessLevelForRole("admin"), "admin");
  assert.equal(getAccessLevelForRole("operations"), "operations");
  assert.equal(getAccessLevelForRole("finance"), "view_only");
  assert.equal(getAccessLevelForRole("hr"), "view_only");
  assert.equal(getAccessLevelForRole("secretary"), "view_only");
  assert.equal(getAccessLevelForRole("customer_representative"), "view_only");
});

test("enforces full system permissions for Admin", () => {
  assert.equal(canManageUsers("admin"), true);
  assert.equal(canMutateDeliveryRecords("admin"), true);
  assert.equal(canImportAndReviewExcel("admin"), true);
  assert.equal(canVerifyPodDocuments("admin"), true);
  assert.equal(hasPermission("admin", "users:manage"), true);
  assert.equal(hasPermission("admin", "deliveries:create"), true);
});

test("grants delivery, import, and POD permissions to Operations while denying User Management", () => {
  assert.equal(canMutateDeliveryRecords("operations"), true);
  assert.equal(canImportAndReviewExcel("operations"), true);
  assert.equal(canVerifyPodDocuments("operations"), true);
  assert.equal(canManageUsers("operations"), false);
  assert.equal(hasPermission("operations", "users:manage"), false);
  assert.equal(hasPermission("operations", "users:view"), false);
});

test("restricts Finance, HR, Secretary, and Customer Representative strictly to view-only permissions", () => {
  const viewOnlyRoles: readonly UserRole[] = [
    "finance",
    "hr",
    "secretary",
    "customer_representative",
  ];

  for (const role of viewOnlyRoles) {
    assert.equal(hasPermission(role, "dashboard:view"), true, `${role} dashboard:view`);
    assert.equal(hasPermission(role, "deliveries:view"), true, `${role} deliveries:view`);
    assert.equal(hasPermission(role, "pod:view"), true, `${role} pod:view`);
    assert.equal(hasPermission(role, "profitability:view"), true, `${role} profitability:view`);
    assert.equal(hasPermission(role, "reports:view"), true, `${role} reports:view`);
    assert.equal(hasPermission(role, "settings:view"), true, `${role} settings:view`);

    assert.equal(canMutateDeliveryRecords(role), false, `${role} must not mutate deliveries`);
    assert.equal(canImportAndReviewExcel(role), false, `${role} must not import Excel`);
    assert.equal(canVerifyPodDocuments(role), false, `${role} must not verify PODs`);
    assert.equal(canManageUsers(role), false, `${role} must not manage users`);
  }
});

test("exposes User Management navigation item only to Admin", () => {
  const adminNav = getAuthorizedNavigationForRole("admin");
  assert.equal(
    adminNav.management.some((item) => item.href === "/user-management"),
    true,
  );

  for (const role of USER_ROLES.filter((r) => r !== "admin")) {
    const nav = getAuthorizedNavigationForRole(role);
    assert.equal(
      nav.management.some((item) => item.href === "/user-management"),
      false,
      `${role} should not see /user-management in navigation`,
    );
  }
});

test("enforces exact company expense permissions (finance:manage)", () => {
  assert.equal(canManageCompanyExpenses("admin"), true, "admin can manage company expenses");
  assert.equal(canManageCompanyExpenses("finance"), true, "finance can manage company expenses");
  assert.equal(canManageCompanyExpenses("operations"), false, "operations cannot manage company expenses");
  assert.equal(canManageCompanyExpenses("hr"), false, "hr cannot manage company expenses");
  assert.equal(canManageCompanyExpenses("secretary"), false, "secretary cannot manage company expenses");
  assert.equal(canManageCompanyExpenses("customer_representative"), false, "customer_representative cannot manage company expenses");
});

test("enforces truck permissions", () => {
  assert.equal(canManageTrucks("admin"), true);
  assert.equal(canManageTrucks("operations"), true);
  assert.equal(canManageTrucks("finance"), false);
  assert.equal(canManageTrucks("hr"), false);
  assert.equal(canManageTrucks("secretary"), false);
  assert.equal(canManageTrucks("customer_representative"), false);
});

test("custom roles: a disabled role grants nothing and deleting a role removes its permissions", () => {
  const created = createCustomRole({ name: `Import Clerk ${Date.now()}`, permissions: ["imports:upload"] });
  assert.equal(created.ok, true);
  if (!created.ok) return;
  const roleId = created.role.id;
  const subject = { roles: ["hr", roleId] };

  assert.ok(resolveEffectivePermissions(subject).includes("imports:upload"), "An enabled custom role grants its permissions");

  updateCustomRole(roleId, { isEnabled: false });
  assert.equal(resolveEffectivePermissions(subject).includes("imports:upload"), false, "A disabled custom role grants nothing");

  updateCustomRole(roleId, { isEnabled: true });
  assert.ok(resolveEffectivePermissions(subject).includes("imports:upload"));

  assert.equal(deleteCustomRole(roleId, 1).ok, true);
  const after = resolveEffectivePermissions(subject);
  assert.equal(after.includes("imports:upload"), false, "Users who had the deleted role lose its permissions");
  assert.deepEqual([...after].sort(), [...resolveEffectivePermissions({ roles: ["hr"] })].sort(), "Only the built-in role permissions remain");
});

test("custom roles: the cache can be replaced from the database and a failed write is rolled back", () => {
  const snapshot = listCustomRoles(true);
  const now = new Date().toISOString();
  replaceAllCustomRoles([
    { id: "role-db-1", name: "Dispatcher", description: "", permissions: ["deliveries:create", "not:a-permission" as never], isEnabled: true, createdBy: "Admin", createdAt: now, updatedAt: now },
  ]);
  assert.deepEqual(listCustomRoles(true).map((r) => r.id), ["role-db-1"], "The database copy replaces the cache");
  assert.deepEqual(findCustomRoleById("role-db-1")?.permissions, ["deliveries:create"], "Unknown permission strings are dropped");

  const before = findCustomRoleById("role-db-1");
  updateCustomRole("role-db-1", { permissions: ["imports:upload"] });
  restoreCustomRole(before, "role-db-1");
  assert.deepEqual(findCustomRoleById("role-db-1")?.permissions, ["deliveries:create"], "A failed update is undone");

  deleteCustomRole("role-db-1");
  restoreCustomRole(before, "role-db-1");
  assert.ok(findCustomRoleById("role-db-1"), "A failed delete is undone");

  const created = createCustomRole({ name: `Temp ${Date.now()}` });
  assert.equal(created.ok, true);
  if (created.ok) {
    restoreCustomRole(null, created.role.id);
    assert.equal(findCustomRoleById(created.role.id), null, "A failed create is undone");
  }

  replaceAllCustomRoles(snapshot);
});
