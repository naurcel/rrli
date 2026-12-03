import fs from "node:fs";
import path from "node:path";

import { isSupabaseAdminConfigured, isSupabaseConfigured } from "../../../lib/config/env.ts";
import { isTestRunner } from "../../../lib/config/test-mode.ts";
import { isDataExportPackageType, type DataExportRequest } from "../data-export-engine.ts";

/**
 * Server-side storage for data export requests, shared by every user and browser.
 *
 * - Supabase mode: the `public.data_export_requests` table (service role only). If the
 *   table or the service-role key is missing, operations fail with
 *   `DataExportStoreUnavailableError` instead of silently falling back to memory.
 * - Preview mode: process memory, persisted to `.routex-runtime/data-export-requests.json`
 *   (memory only under the test runner).
 */

export class DataExportStoreUnavailableError extends Error {
  constructor(message = "Data export requests are unavailable. Apply the latest database migrations.") {
    super(message);
    this.name = "DataExportStoreUnavailableError";
  }
}

const TABLE = "data_export_requests";
const STORE_PATH = path.resolve(process.cwd(), ".routex-runtime", "data-export-requests.json");
const GLOBAL_KEY = "__routex_data_export_requests_map__";

const globalStore = globalThis as typeof globalThis & {
  [GLOBAL_KEY]?: Map<string, DataExportRequest>;
};

function isValidRequest(value: unknown): value is DataExportRequest {
  const r = value as Partial<DataExportRequest> | null;
  return Boolean(
    r &&
      typeof r.id === "string" &&
      typeof r.requestedByUserId === "string" &&
      isDataExportPackageType(r.packageType) &&
      (r.status === "pending" || r.status === "approved" || r.status === "rejected"),
  );
}

function getMemoryStore(): Map<string, DataExportRequest> {
  let map = globalStore[GLOBAL_KEY];
  if (!map) {
    map = new Map<string, DataExportRequest>();
    if (!isTestRunner) {
      try {
        if (fs.existsSync(STORE_PATH)) {
          const parsed = JSON.parse(fs.readFileSync(STORE_PATH, "utf8")) as unknown;
          if (Array.isArray(parsed)) {
            for (const item of parsed) {
              if (isValidRequest(item)) map.set(item.id, item);
            }
          }
        }
      } catch {
        // Start empty if the file is unreadable.
      }
    }
    globalStore[GLOBAL_KEY] = map;
  }
  return map;
}

function persistMemoryStore(map: Map<string, DataExportRequest>): void {
  if (isTestRunner) return;
  try {
    fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
    fs.writeFileSync(STORE_PATH, JSON.stringify(Array.from(map.values()), null, 2), "utf8");
  } catch {
    // Read-only filesystem: keep the in-memory copy.
  }
}

function usesDatabase(): boolean {
  return !isTestRunner && isSupabaseConfigured();
}

async function getAdminClient() {
  if (!isSupabaseAdminConfigured()) {
    throw new DataExportStoreUnavailableError(
      "Data export requests need SUPABASE_SERVICE_ROLE_KEY on the server.",
    );
  }
  const { createAdminSupabaseClient } = await import("../../../lib/supabase/server.ts");
  return createAdminSupabaseClient();
}

function sortNewestFirst(list: DataExportRequest[]): DataExportRequest[] {
  return list.sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
}

/** Lists requests, newest first. Pass `requestedByUserId` to return only that user's requests. */
export async function listDataExportRequests(filter?: {
  requestedByUserId?: string;
}): Promise<DataExportRequest[]> {
  if (!usesDatabase()) {
    const all = Array.from(getMemoryStore().values());
    const scoped = filter?.requestedByUserId
      ? all.filter((r) => r.requestedByUserId === filter.requestedByUserId)
      : all;
    return sortNewestFirst(scoped.map((r) => ({ ...r })));
  }

  const supabase = await getAdminClient();
  let query = supabase.from(TABLE).select("payload").order("created_at", { ascending: false });
  if (filter?.requestedByUserId) {
    query = query.eq("requested_by_user_id", filter.requestedByUserId);
  }
  const { data, error } = await query;
  if (error || !Array.isArray(data)) {
    throw new DataExportStoreUnavailableError();
  }
  return data.map((row) => row?.payload).filter(isValidRequest);
}

export async function getDataExportRequest(id: string): Promise<DataExportRequest | null> {
  if (!usesDatabase()) {
    const found = getMemoryStore().get(id);
    return found ? { ...found } : null;
  }

  const supabase = await getAdminClient();
  const { data, error } = await supabase.from(TABLE).select("payload").eq("id", id).maybeSingle();
  if (error) {
    throw new DataExportStoreUnavailableError();
  }
  const payload = data?.payload;
  return isValidRequest(payload) ? payload : null;
}

export async function insertDataExportRequest(request: DataExportRequest): Promise<void> {
  if (!usesDatabase()) {
    const map = getMemoryStore();
    map.set(request.id, { ...request });
    persistMemoryStore(map);
    return;
  }

  const supabase = await getAdminClient();
  const { error } = await supabase.from(TABLE).insert({
    id: request.id,
    status: request.status,
    package_type: request.packageType,
    requested_by_user_id: request.requestedByUserId,
    requested_by_username: request.requestedByUsername,
    payload: request,
    created_at: request.requestedAt,
    updated_at: request.requestedAt,
  });
  if (error) {
    throw new DataExportStoreUnavailableError();
  }
}

/**
 * Saves a decided request, but only if it is still pending in storage, so two Admins
 * deciding at the same time cannot overwrite each other. Returns false if it was no
 * longer pending.
 */
export async function saveDataExportDecision(request: DataExportRequest): Promise<boolean> {
  const now = request.reviewedAt ?? new Date().toISOString();

  if (!usesDatabase()) {
    const map = getMemoryStore();
    const current = map.get(request.id);
    if (!current || current.status !== "pending") return false;
    map.set(request.id, { ...request });
    persistMemoryStore(map);
    return true;
  }

  const supabase = await getAdminClient();
  const { data, error } = await supabase
    .from(TABLE)
    .update({ status: request.status, payload: request, updated_at: now })
    .eq("id", request.id)
    .eq("status", "pending")
    .select("id");
  if (error) {
    throw new DataExportStoreUnavailableError();
  }
  return Array.isArray(data) && data.length > 0;
}

/** Test helper: empties the in-memory store. */
export function clearDataExportRequestsForTesting(): void {
  getMemoryStore().clear();
}
