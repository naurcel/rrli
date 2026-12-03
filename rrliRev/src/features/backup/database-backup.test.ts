import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  BACKUP_FORMAT,
  BACKUP_TABLES,
  GENERATED_COLUMNS,
  buildScriptBackupAuditRow,
  checkCompatibility,
  collectDatabaseBackup,
  parseDatabaseBackup,
  prepareRowForInsert,
  projectRefFromUrl,
  recordScriptBackupAudit,
  restoreDatabaseBackup,
  type DatabaseBackup,
  type TargetColumns,
} from "./database-backup.ts";

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");
const migrationText = readdirSync(MIGRATIONS)
  .sort()
  .map((f) => readFileSync(join(MIGRATIONS, f), "utf8"))
  .join("\n");

/** table → referenced public tables, from "create table" blocks and "alter table" lines. */
function migrationForeignKeys(): Map<string, Set<string>> {
  const refs = new Map<string, Set<string>>();
  let current: string | null = null;
  for (const line of migrationText.split("\n")) {
    const created = /create table if not exists public\.(\w+)/i.exec(line);
    const altered = /alter table (?:if exists )?public\.(\w+)/i.exec(line);
    if (created) {
      current = created[1];
      if (!refs.has(current)) refs.set(current, new Set());
      continue;
    }
    if (altered) current = altered[1];
    for (const m of line.matchAll(/references public\.(\w+)/gi)) {
      if (current && m[1] !== current) refs.get(current)?.add(m[1]);
    }
  }
  return refs;
}

test("the backup covers every table the migrations create", () => {
  const created = [...migrationForeignKeys().keys()].sort();
  assert.deepEqual([...BACKUP_TABLES].sort(), created);
});

test("tables are restored after every table they reference", () => {
  const order = new Map(BACKUP_TABLES.map((t, i) => [t as string, i]));
  for (const [table, parents] of migrationForeignKeys()) {
    for (const parent of parents) {
      assert.ok(order.get(parent)! < order.get(table)!, `${parent} must come before ${table}`);
    }
  }
});

test("generated columns match the migrations", () => {
  const generated = [...migrationText.matchAll(/^\s+(\w+) [\w(), ]+ generated always as/gim)].map((m) => m[1]).sort();
  assert.deepEqual([...(GENERATED_COLUMNS.deliveries ?? [])].sort(), generated);
});

test("the password-hash function is callable only by the service role", () => {
  const sql = readFileSync(join(MIGRATIONS, "20261207000000_backup_auth_users.sql"), "utf8");
  assert.match(sql, /security definer/);
  assert.match(sql, /set search_path = ''/);
  for (const role of ["public", "anon", "authenticated"]) {
    assert.match(sql, new RegExp(`revoke all on function public\\.backup_export_auth_users\\(\\) from ${role};`));
  }
  assert.match(sql, /grant execute on function public\.backup_export_auth_users\(\) to service_role;/);
});

test("the backup download is Superadmin-only and audited", () => {
  const route = readFileSync(join(process.cwd(), "src", "app", "api", "admin", "backup", "route.ts"), "utf8");
  assert.match(route, /await verifySuperadminOnly\(\)/);
  assert.match(route, /action: "database\.backup_downloaded"/);
  assert.doesNotMatch(route, /export async function (POST|PUT|PATCH|DELETE)/);
});

test("backup folders are never committed", () => {
  assert.match(readFileSync(join(process.cwd(), ".gitignore"), "utf8"), /^backups\/$/m);
});

// ---------------------------------------------------------------------------
// Fake Supabase client
// ---------------------------------------------------------------------------

type Rows = Record<string, Array<Record<string, unknown>>>;

interface FakeState {
  tables: Rows;
  files: Record<string, { bytes: Uint8Array; contentType: string }>;
  authUsers: Array<Record<string, unknown>>;
  rpcAvailable: boolean;
  calls: string[];
}

function fakeClient(state: FakeState): SupabaseClient {
  const from = (table: string) => {
    const rows = () => (state.tables[table] ??= []);
    let filter: ((row: Record<string, unknown>) => boolean) | null = null;
    let pending: Record<string, unknown> | null = null;
    const update = {
      eq(column: string, value: unknown) {
        filter = (r) => r[column] === value;
        return update;
      },
      in(column: string, values: unknown[]) {
        filter = (r) => values.includes(r[column]);
        return update;
      },
      then(resolve: (v: { error: null }) => void) {
        for (const row of rows()) if (filter!(row)) Object.assign(row, pending);
        state.calls.push(`update:${table}`);
        resolve({ error: null });
      },
    };
    return {
      select(_columns: string, options?: { head?: boolean }) {
        if (options?.head) return Promise.resolve({ count: rows().length, error: null });
        const query = {
          order: () => query,
          range: (from: number, to: number) => Promise.resolve({ data: rows().slice(from, to + 1), error: null }),
        };
        return query;
      },
      insert(chunk: Array<Record<string, unknown>>) {
        state.calls.push(`insert:${table}`);
        rows().push(...chunk.map((r) => ({ ...r })));
        return Promise.resolve({ error: null });
      },
      upsert(chunk: Array<Record<string, unknown>>) {
        state.calls.push(`upsert:${table}`);
        rows().push(...chunk.map((r) => ({ ...r })));
        return Promise.resolve({ error: null });
      },
      update(values: Record<string, unknown>) {
        pending = values;
        return update;
      },
    };
  };

  return {
    from,
    rpc: async (name: string) =>
      state.rpcAvailable && name === "backup_export_auth_users"
        ? { data: state.authUsers, error: null }
        : { data: null, error: { message: "function not found" } },
    auth: {
      admin: {
        listUsers: async () => ({
          data: { users: state.authUsers.map((u) => ({ id: u.id, email: u.email, user_metadata: {}, app_metadata: {}, created_at: u.created_at })) },
          error: null,
        }),
        createUser: async (attributes: Record<string, unknown>) => {
          state.calls.push(`createUser:${String(attributes.id)}:${attributes.password_hash ? "hash" : "temp"}`);
          state.authUsers.push(attributes);
          return { data: {}, error: null };
        },
      },
    },
    storage: {
      from: () => ({
        list: async (prefix: string) => {
          const names = new Map<string, boolean>();
          for (const path of Object.keys(state.files)) {
            if (prefix && !path.startsWith(`${prefix}/`)) continue;
            const rest = prefix ? path.slice(prefix.length + 1) : path;
            const [head, ...tail] = rest.split("/");
            names.set(head, tail.length > 0);
          }
          return {
            data: [...names].map(([name, isFolder]) => ({
              name,
              id: isFolder ? null : name,
              metadata: isFolder ? null : { size: state.files[prefix ? `${prefix}/${name}` : name].bytes.length, mimetype: "application/pdf" },
            })),
            error: null,
          };
        },
        upload: async (path: string, bytes: Uint8Array, options: { contentType: string }) => {
          state.files[path] = { bytes, contentType: options.contentType };
          state.calls.push(`upload:${path}`);
          return { error: null };
        },
      }),
    },
  } as unknown as SupabaseClient;
}

function emptyState(): FakeState {
  return { tables: {}, files: {}, authUsers: [], rpcAvailable: true, calls: [] };
}

function sourceState(): FakeState {
  const state = emptyState();
  state.authUsers = [{ id: "u1", email: "president@rrli.local", encrypted_password: "$2a$10$hash", raw_user_meta_data: { username: "president" }, raw_app_meta_data: {}, created_at: "2026-01-01T00:00:00Z" }];
  state.tables.user_profiles = [{ id: "u1", username: "president", must_change_password: false }];
  state.tables.deliveries = [
    {
      id: "d1",
      waybill_number: "WB-1",
      delivery_rate: 12000,
      additional_charges: 500,
      helper2_id: null,
      total_expenses: 7000,
      net_income: 5000,
      profit_margin: 41.67,
      financial_state: "finalized",
      financial_finalized_at: "2026-02-01T08:00:00Z",
      financial_finalized_by: "u1",
      updated_at: "2026-02-01T08:00:00Z",
    },
  ];
  state.tables.delivery_dropoffs = [{ id: "s1", delivery_id: "d1", pod_submitted: true }];
  state.tables.delivery_activity = [{ id: 41, delivery_id: "d1", action: "created" }];
  state.tables.audit_logs = [{ id: "aud-1", action: "delivery.created" }];
  state.files["deliveries/d1/pod.pdf"] = { bytes: new Uint8Array([1, 2, 3]), contentType: "application/pdf" };
  return state;
}

function targetColumnsFor(state: FakeState, extra: Record<string, string[]> = {}): TargetColumns {
  const columns: TargetColumns = new Map();
  for (const table of BACKUP_TABLES) {
    const names = new Set<string>(extra[table] ?? []);
    for (const row of state.tables[table] ?? []) for (const key of Object.keys(row)) names.add(key);
    columns.set(table, names);
  }
  return columns;
}

async function makeBackup(state = sourceState()): Promise<DatabaseBackup> {
  return collectDatabaseBackup(fakeClient(state), {
    generatedBy: "president",
    sourceUrl: "https://oldproject.supabase.co",
    now: new Date("2026-12-04T10:00:00Z"),
  });
}

test("a backup holds every table, the accounts with password hashes, and the file list", async () => {
  const backup = await makeBackup();
  assert.equal(backup.format, BACKUP_FORMAT);
  assert.equal(backup.sourceProject, "oldproject");
  assert.deepEqual(Object.keys(backup.tables), [...BACKUP_TABLES]);
  assert.equal(backup.rowCounts.deliveries, 1);
  assert.equal(backup.tables.deliveries[0].additional_charges, 500);
  assert.equal(backup.auth.passwordsIncluded, true);
  assert.equal(backup.auth.users[0].encryptedPassword, "$2a$10$hash");
  assert.deepEqual(backup.storage.files.map((f) => f.path), ["deliveries/d1/pod.pdf"]);
  assert.equal(backup.storage.filesIncluded, false);
});

test("without the hash function the backup still lists accounts, marked as having no passwords", async () => {
  const state = sourceState();
  state.rpcAvailable = false;
  const backup = await makeBackup(state);
  assert.equal(backup.auth.passwordsIncluded, false);
  assert.equal(backup.auth.users.length, 1);
  assert.equal(backup.auth.users[0].encryptedPassword, null);
});

test("a backup survives a JSON round trip and other files are rejected", async () => {
  const backup = await makeBackup();
  assert.deepEqual(parseDatabaseBackup(JSON.stringify(backup)), backup);
  assert.throws(() => parseDatabaseBackup("{}"), /not a RouteX database backup/);
  assert.throws(() => parseDatabaseBackup("nope"), /not valid JSON/);
  assert.throws(() => parseDatabaseBackup(JSON.stringify({ ...backup, formatVersion: 99 })), /Unsupported/);
});

test("generated columns and regenerated ids are left for the target database", () => {
  const delivery = prepareRowForInsert("deliveries", { id: "d1", delivery_rate: 1, total_expenses: 2, net_income: 3, profit_margin: 4 });
  assert.deepEqual(delivery, { id: "d1", delivery_rate: 1 });
  assert.deepEqual(prepareRowForInsert("delivery_activity", { id: 41, action: "x" }), { action: "x" });
  assert.deepEqual(prepareRowForInsert("audit_logs", { id: "aud-1" }), { id: "aud-1" });
});

test("the compatibility check reports only missing columns that hold data", async () => {
  const backup = await makeBackup();
  const target = targetColumnsFor(sourceState());
  target.get("deliveries")!.delete("additional_charges");
  target.get("deliveries")!.delete("helper2_id"); // null in every row: nothing lost
  const report = checkCompatibility(backup, target);
  assert.deepEqual(report.missingColumns, [{ table: "deliveries", column: "additional_charges", rowsWithData: 1 }]);
  target.delete("audit_logs");
  assert.deepEqual(checkCompatibility(backup, target).missingTables, ["audit_logs"]);
});

test("restore refuses a target that would lose data, unless told to drop it", async () => {
  const backup = await makeBackup();
  const target = targetColumnsFor(sourceState());
  target.get("deliveries")!.delete("additional_charges");
  await assert.rejects(restoreDatabaseBackup(fakeClient(emptyState()), backup, { target }), /additional_charges/);

  const state = emptyState();
  const result = await restoreDatabaseBackup(fakeClient(state), backup, { target, allowMissingColumns: true });
  assert.deepEqual(result.droppedColumns, ["deliveries.additional_charges"]);
  assert.equal("additional_charges" in state.tables.deliveries[0], false);
});

test("restore recreates accounts first, then tables parents-first, then files", async () => {
  const backup = await makeBackup();
  const state = emptyState();
  const files: Record<string, Uint8Array> = { "deliveries/d1/pod.pdf": new Uint8Array([1, 2, 3]) };
  const result = await restoreDatabaseBackup(fakeClient(state), backup, {
    target: targetColumnsFor(sourceState()),
    readFile: (path) => files[path] ?? null,
  });

  assert.equal(state.calls[0], "createUser:u1:hash");
  const firstInsert = (table: string) => state.calls.findIndex((c) => c.endsWith(`:${table}`));
  assert.ok(firstInsert("user_profiles") < firstInsert("deliveries"));
  assert.ok(firstInsert("deliveries") < firstInsert("delivery_dropoffs"));
  assert.ok(state.calls.includes("insert:delivery_activity"), "regenerated-id tables are inserted, not upserted");

  const restored = state.tables.deliveries[0];
  assert.equal("total_expenses" in restored, false, "generated columns are not inserted");
  assert.equal(restored.financial_finalized_at, "2026-02-01T08:00:00Z");
  assert.equal(state.tables.delivery_activity[0].id, undefined);
  assert.equal(result.filesUploaded, 1);
  assert.deepEqual(state.files["deliveries/d1/pod.pdf"].bytes, new Uint8Array([1, 2, 3]));
  assert.deepEqual(result.filesMissing, []);
});

test("accounts without a hash get the temporary password and must change it", async () => {
  const source = sourceState();
  source.rpcAvailable = false;
  const backup = await makeBackup(source);
  const target = targetColumnsFor(sourceState());

  await assert.rejects(restoreDatabaseBackup(fakeClient(emptyState()), backup, { target }), /temporary password is required/);

  const state = emptyState();
  const result = await restoreDatabaseBackup(fakeClient(state), backup, { target, temporaryPassword: "Temp-Pass-2026!" });
  assert.equal(state.calls[0], "createUser:u1:temp");
  assert.deepEqual(result.usersWithoutPassword, ["president@rrli.local"]);
  assert.equal(state.tables.user_profiles[0].must_change_password, true);
  assert.deepEqual(result.filesMissing, ["deliveries/d1/pod.pdf"], "files not supplied are reported");
});

test("project refs are read from Supabase URLs", () => {
  assert.equal(projectRefFromUrl("https://kkyyxbwtrioidhvyxaaq.supabase.co"), "kkyyxbwtrioidhvyxaaq");
  assert.equal(projectRefFromUrl("http://127.0.0.1:54321"), "127.0.0.1");
});

test("a backup made with the script is recorded in the audit log under the Superadmin (DR-028)", async () => {
  const backup = {
    generatedAt: "2026-12-04T01:00:00.000Z",
    rowCounts: { deliveries: 5 } as DatabaseBackup["rowCounts"],
    auth: { passwordsIncluded: true, users: [{}, {}] } as unknown as DatabaseBackup["auth"],
    storage: { bucket: "delivery-documents", files: [{ path: "a.jpg", size: 1, contentType: "image/jpeg" }], filesIncluded: true },
  };
  const row = buildScriptBackupAuditRow(backup, { id: "sa-1", email: "sa@example.com", username: "boss" }, 1);
  assert.equal(row.action, "database.backup_downloaded");
  assert.equal(row.actor_id, "sa-1");
  assert.equal(row.occurred_at, "2026-12-04T01:00:00.000Z");
  assert.match(String(row.id), /^aud-[0-9a-f]{8}$/);
  assert.deepEqual((row.changes as Record<string, unknown>).filesCopied, 1);

  const inserted: unknown[] = [];
  const client = {
    from(table: string) {
      if (table === "user_profiles") {
        return { select: () => ({ eq: () => ({ limit: () => ({ maybeSingle: async () => ({ data: { id: "sa-1", email: "sa@example.com", username: "boss" }, error: null }) }) }) }) };
      }
      return { insert: async (value: unknown) => { inserted.push(value); return { error: null }; } };
    },
  } as unknown as Parameters<typeof recordScriptBackupAudit>[0];
  await recordScriptBackupAudit(client, backup, 1);
  assert.equal(inserted.length, 1);
  assert.equal((inserted[0] as Record<string, unknown>).actor_id, "sa-1");
});
