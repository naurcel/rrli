import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { isLocalMockAuthEnabled, isProductionEnvironment } from "../config/env.ts";
import { canDeleteCompanyExpenses, canManageCompanyExpenses } from "./rbac.ts";
import { INITIAL_SERVER_ACCOUNTS } from "./server-account-store.ts";

const SRC_ROOT = path.resolve(process.cwd(), "src");

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(SRC_ROOT, relPath), "utf8");
}

test("Production mode disables local/mock authentication even when Supabase is unconfigured", () => {
  const originalEnv = { ...process.env };
  try {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    assert.equal(isProductionEnvironment(), true);
    assert.equal(isLocalMockAuthEnabled(), false);
  } finally {
    process.env = originalEnv;
  }
});

test("Seed accounts do not store plaintext legacySeedPassword or altSeedPassword", () => {
  const storeSource = readSrc("lib/auth/server-account-store.ts");
  assert.equal(storeSource.includes("legacySeedPassword"), false);
  assert.equal(storeSource.includes("altSeedPassword"), false);
  for (const account of INITIAL_SERVER_ACCOUNTS) {
    assert.equal("legacySeedPassword" in account, false);
    assert.equal("altSeedPassword" in account, false);
    assert.ok(account.passwordHash.startsWith("$argon2id$"), `Account ${account.username} must use argon2id hash (got: ${account.passwordHash.slice(0, 20)})`);
  }
});

test("server-session.ts and proxy.ts never trust user_metadata for roles or Superadmin privileges", () => {
  const sessionSource = readSrc("lib/auth/server-session.ts");
  const proxySource = readSrc("proxy.ts");

  assert.equal(sessionSource.includes("user_metadata?.is_superadmin"), false);
  assert.equal(sessionSource.includes("user_metadata?.designation"), false);
  assert.equal(sessionSource.includes("user_metadata?.role"), false);

  assert.equal(proxySource.includes("user_metadata?.is_superadmin"), false);
  assert.equal(proxySource.includes("user_metadata?.designation"), false);
  assert.equal(proxySource.includes("user_metadata?.role"), false);
});

test("login/route.ts fails securely in production and never falls back to local credentials when Supabase is configured", () => {
  const loginSource = readSrc("app/api/auth/login/route.ts");
  assert.ok(loginSource.includes("isProductionEnvironment() && !isSupabaseConfigured()"));
  assert.ok(loginSource.includes("isLocalMockAuthEnabled()"));
  assert.equal(loginSource.includes("fall through to local credentials"), false);
});

test("users/route.ts enforces Superadmin authority and invalidates caches on all mutations", () => {
  const usersSource = readSrc("app/api/users/route.ts");
  assert.ok(usersSource.includes("SUPERADMIN_IMMUTABLE"));
  assert.ok(usersSource.includes("SUPERADMIN_AUTHORITY_REQUIRED"));

  const serverCacheInvalidations = (usersSource.match(/invalidateServerActorCache\(/g) ?? []).length;
  const proxyCacheInvalidations = (usersSource.match(/invalidateProxyProfileCache\(/g) ?? []).length;
  assert.ok(serverCacheInvalidations >= 7, `Expected >=7 server cache invalidations, got ${serverCacheInvalidations}`);
  assert.ok(proxyCacheInvalidations >= 7, `Expected >=7 proxy cache invalidations, got ${proxyCacheInvalidations}`);
});

test("File upload routes enforce MIME type allowlists", () => {
  const truckPhotoSource = readSrc("app/api/trucks/photo/route.ts");
  const supportingDocSource = readSrc("app/api/deliveries/supporting-documents/route.ts");

  assert.ok(truckPhotoSource.includes("ALLOWED_TRUCK_IMAGE_MIME_TYPES"));
  assert.ok(supportingDocSource.includes("allowedSupportingMimeTypes"));
});

test("refresh-databases/route.ts is disabled in production and restricted to Superadmin only", () => {
  const refreshSource = readSrc("app/api/admin/refresh-databases/route.ts");
  assert.ok(refreshSource.includes("isProductionEnvironment()"));
  assert.ok(refreshSource.includes("REFRESH_DISABLED_IN_PRODUCTION"));
  assert.ok(refreshSource.includes("verifySuperadminOnly()"));
});

test("forgot-password/route.ts supports Supabase user_profiles recovery and Auth password updates", () => {
  const forgotSource = readSrc("app/api/auth/forgot-password/route.ts");
  assert.ok(forgotSource.includes("findSupabaseRecoveryProfile"));
  assert.ok(forgotSource.includes("auth.admin.updateUserById"));
});

test("Finance role cannot delete finance records by default and DELETE endpoint enforces finance:delete", () => {
  assert.equal(canManageCompanyExpenses("finance"), true);
  assert.equal(canDeleteCompanyExpenses("finance"), false);
  assert.equal(canDeleteCompanyExpenses("operations"), false);
  assert.equal(canDeleteCompanyExpenses("admin"), true);

  const deleteRouteSource = readSrc("app/api/finance/expenses/[id]/route.ts");
  assert.ok(deleteRouteSource.includes('verifyServerPermission("finance:delete")'));
});
