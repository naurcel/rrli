import "server-only";

import { isSupabaseAdminConfigured, isSupabaseConfigured } from "@/lib/config/env";
import { isTestRunner } from "@/lib/config/test-mode";
import { createAdminSupabaseClient } from "@/lib/supabase/server";

import { replaceAllCustomRoles, type CustomRoleRecord } from "./custom-role-store";
import type { Permission } from "./rbac";

/**
 * Keeps custom roles in `public.custom_roles` when Supabase is configured, so they survive
 * restarts and are shared by every server instance. The in-memory store
 * (`custom-role-store.ts`) stays the synchronous cache the permission engine reads; this
 * module refreshes it from the table and writes every change through to it.
 * In preview mode and under the test runner, roles stay in memory only.
 */

const TABLE = "custom_roles";
const REFRESH_INTERVAL_MS = 5_000;

const syncState = globalThis as typeof globalThis & {
  __ROUTEX_CUSTOM_ROLES_SYNCED_AT__?: number;
  __ROUTEX_CUSTOM_ROLES_SYNC__?: Promise<void> | null;
};

export class CustomRoleStoreUnavailableError extends Error {
  constructor(message = "Custom roles could not be saved to the database. Try again.") {
    super(message);
    this.name = "CustomRoleStoreUnavailableError";
  }
}

export function customRolesUseDatabase(): boolean {
  return !isTestRunner && isSupabaseConfigured() && isSupabaseAdminConfigured();
}

type CustomRoleRow = {
  id: string;
  name: string;
  description: string | null;
  permissions: string[] | null;
  is_enabled: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

function fromRow(row: CustomRoleRow): CustomRoleRecord {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? "",
    permissions: (row.permissions ?? []) as Permission[],
    isEnabled: row.is_enabled,
    createdBy: row.created_by ?? "Admin",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toRow(role: CustomRoleRecord): CustomRoleRow {
  return {
    id: role.id,
    name: role.name,
    description: role.description,
    permissions: [...role.permissions],
    is_enabled: role.isEnabled,
    created_by: role.createdBy,
    created_at: role.createdAt,
    updated_at: role.updatedAt,
  };
}

async function loadFromDatabase(): Promise<void> {
  const { data, error } = await createAdminSupabaseClient()
    .from(TABLE)
    .select("id, name, description, permissions, is_enabled, created_by, created_at, updated_at")
    .order("created_at", { ascending: true });
  if (error || !Array.isArray(data)) {
    throw new CustomRoleStoreUnavailableError("Custom roles could not be loaded from the database.");
  }
  replaceAllCustomRoles((data as CustomRoleRow[]).map(fromRow));
  syncState.__ROUTEX_CUSTOM_ROLES_SYNCED_AT__ = Date.now();
}

/**
 * Refreshes the cached custom roles from the database (at most every few seconds unless
 * `force` is set). If the database cannot be read, the last cached roles are kept.
 */
export async function syncCustomRolesFromDatabase(options?: { force?: boolean }): Promise<void> {
  if (!customRolesUseDatabase()) return;
  const age = Date.now() - (syncState.__ROUTEX_CUSTOM_ROLES_SYNCED_AT__ ?? 0);
  if (!options?.force && age < REFRESH_INTERVAL_MS) return;

  if (!syncState.__ROUTEX_CUSTOM_ROLES_SYNC__) {
    syncState.__ROUTEX_CUSTOM_ROLES_SYNC__ = loadFromDatabase()
      .catch(() => {
        // Keep serving the last known roles rather than failing every request.
      })
      .finally(() => {
        syncState.__ROUTEX_CUSTOM_ROLES_SYNC__ = null;
      });
  }
  await syncState.__ROUTEX_CUSTOM_ROLES_SYNC__;
}

/** Writes a created or updated role to the database. Throws if the write fails. */
export async function saveCustomRoleToDatabase(role: CustomRoleRecord): Promise<void> {
  if (!customRolesUseDatabase()) return;
  const { error } = await createAdminSupabaseClient().from(TABLE).upsert(toRow(role));
  if (error) throw new CustomRoleStoreUnavailableError();
}

/** Deletes a role from the database. Throws if the delete fails. */
export async function deleteCustomRoleFromDatabase(id: string): Promise<void> {
  if (!customRolesUseDatabase()) return;
  const { error } = await createAdminSupabaseClient().from(TABLE).delete().eq("id", id);
  if (error) throw new CustomRoleStoreUnavailableError();
}
