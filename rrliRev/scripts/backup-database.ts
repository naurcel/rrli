/**
 * npm run db:backup [-- <output folder>]
 *
 * Writes a full RouteX backup of the project in .env.local:
 *   <folder>/backup.json   every table, the login accounts (with password hashes), file list
 *   <folder>/files/...     every file in the delivery-documents storage bucket
 *
 * It changes no records; it only adds one audit log entry for the backup (SRS DR-028).
 * Keep the folder offline and private: it holds password hashes and personal data (RA 10173).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";

import { collectDatabaseBackup, recordScriptBackupAudit } from "../src/features/backup/database-backup.ts";

function loadEnvironmentFile(filename: string): void {
  const path = resolve(process.cwd(), filename);
  if (!existsSync(path)) return;
  for (const rawLine of readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const separator = line.indexOf("=");
    if (separator < 1) continue;
    const key = line.slice(0, separator).trim().replace(/^export\s+/, "");
    let value = line.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    process.env[key] ??= value;
  }
}

async function main(): Promise<void> {
  loadEnvironmentFile(".env.local");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env.local.");

  const client = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  console.log(`Backing up ${url}`);
  const backup = await collectDatabaseBackup(client, { generatedBy: "db:backup script", sourceUrl: url, log: (m) => console.log(`  ${m}`) });

  const folder = resolve(process.argv[2] ?? join("backups", `routex-backup-${backup.generatedAt.slice(0, 19).replace(/[:T]/g, "-")}`));
  mkdirSync(join(folder, "files"), { recursive: true });

  let copied = 0;
  for (const file of backup.storage.files) {
    const { data, error } = await client.storage.from(backup.storage.bucket).download(file.path);
    if (error || !data) throw new Error(`Could not download ${file.path}: ${error?.message ?? "no data"}`);
    const target = join(folder, "files", ...file.path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, Buffer.from(await data.arrayBuffer()));
    copied += 1;
  }
  backup.storage.filesIncluded = true;
  writeFileSync(join(folder, "backup.json"), JSON.stringify(backup, null, 1));

  console.log(`\nBackup written to ${folder}`);
  console.log(`  ${Object.values(backup.rowCounts).reduce((a, b) => a + b, 0)} rows, ${backup.auth.users.length} accounts, ${copied} files`);
  try {
    await recordScriptBackupAudit(client, backup, copied);
    console.log("  Recorded in the audit log.");
  } catch (error) {
    console.error(`  WARNING: the backup was written but could not be recorded in the audit log: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
  if (!backup.auth.passwordsIncluded) {
    console.log("  WARNING: password hashes were not included (apply migration 20261207000000_backup_auth_users).");
  }
}

main().catch((error: unknown) => {
  console.error(`\nBackup failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
