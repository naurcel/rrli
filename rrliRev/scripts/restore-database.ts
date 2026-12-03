/**
 * npm run db:restore -- <backup folder or .json> --env-file <file> --confirm <project-ref> [options]
 *
 * Restores a RouteX backup into a NEW, EMPTY Supabase project. Steps before running:
 *   1. Create the new Supabase project.
 *   2. Apply every migration to it:  npx supabase link --project-ref <ref>  then  npx supabase db push
 *   3. Put its URL and service role key in a separate env file (never .env.local), e.g.
 *        NEXT_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co
 *        SUPABASE_SERVICE_ROLE_KEY=...
 *
 * Options:
 *   --check                   only compare the backup with the target and report; change nothing
 *   --allow-missing-columns   restore even if the target lacks some backed-up columns (their data is dropped)
 *   --temp-password <pw>      password for accounts backed up without a hash (users must change it)
 *
 * The script refuses to run if the target already holds users, deliveries, trucks or
 * finance entries, so it can never overwrite a live database.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";

import {
  checkCompatibility,
  describeCompatibility,
  fetchTargetColumns,
  findNonEmptyTables,
  parseDatabaseBackup,
  projectRefFromUrl,
  restoreDatabaseBackup,
} from "../src/features/backup/database-backup.ts";

function readEnvironmentFile(path: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const rawLine of readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const separator = line.indexOf("=");
    if (separator < 1) continue;
    let value = line.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    values[line.slice(0, separator).trim().replace(/^export\s+/, "")] = value;
  }
  return values;
}

function option(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function main(): Promise<void> {
  const source = process.argv[2];
  const envFile = option("--env-file");
  const confirm = option("--confirm");
  const checkOnly = process.argv.includes("--check");
  if (!source || source.startsWith("--") || !envFile) {
    throw new Error("Usage: npm run db:restore -- <backup folder or .json> --env-file <file> --confirm <project-ref> [--check]");
  }
  if (resolve(envFile) === resolve(".env.local")) {
    throw new Error("Use a separate env file for the restore target, not .env.local.");
  }

  const env = readEnvironmentFile(resolve(envFile));
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error(`${envFile} must set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.`);
  const targetRef = projectRefFromUrl(url);

  const folder = statSync(resolve(source)).isDirectory() ? resolve(source) : null;
  const backup = parseDatabaseBackup(readFileSync(folder ? join(folder, "backup.json") : resolve(source), "utf8"));
  console.log(`Backup of ${backup.sourceProject} made ${backup.generatedAt} by ${backup.generatedBy}`);
  console.log(`Target project: ${targetRef}`);

  if (backup.sourceProject === targetRef && !checkOnly) {
    throw new Error("The target is the same project the backup came from. Restore only into a new, empty project.");
  }

  const client = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const target = await fetchTargetColumns(url, key);
  const problems = describeCompatibility(checkCompatibility(backup, target));
  const nonEmpty = await findNonEmptyTables(client);

  if (checkOnly) {
    console.log(problems.length ? `\nSchema differences:\n- ${problems.join("\n- ")}` : "\nSchema: the target can hold every backed-up column.");
    console.log(nonEmpty.length ? `Target is NOT empty: ${nonEmpty.join(", ")}` : "Target is empty.");
    console.log(`Accounts: ${backup.auth.users.length}${backup.auth.passwordsIncluded ? " with passwords" : " WITHOUT passwords (needs --temp-password)"}`);
    console.log(`Files: ${backup.storage.files.length}${folder && backup.storage.filesIncluded ? " included" : " not included in this backup"}`);
    return;
  }

  if (confirm !== targetRef) throw new Error(`Add --confirm ${targetRef} to restore into this project.`);
  if (nonEmpty.length) throw new Error(`The target already holds data: ${nonEmpty.join(", ")}. Restore only into an empty project.`);

  const filesFolder = folder && backup.storage.filesIncluded ? join(folder, "files") : null;
  const result = await restoreDatabaseBackup(client, backup, {
    target,
    allowMissingColumns: process.argv.includes("--allow-missing-columns"),
    temporaryPassword: option("--temp-password"),
    readFile: filesFolder
      ? (path) => {
          const file = join(filesFolder, ...path.split("/"));
          return existsSync(file) ? readFileSync(file) : null;
        }
      : undefined,
    log: (m) => console.log(`  ${m}`),
  });

  console.log("\nRestore finished.");
  if (result.droppedColumns.length) console.log(`  Columns not restored (target lacks them): ${result.droppedColumns.join(", ")}`);
  if (result.usersWithoutPassword.length) console.log(`  Accounts given the temporary password: ${result.usersWithoutPassword.join(", ")}`);
  if (result.filesMissing.length) console.log(`  Files not restored: ${result.filesMissing.length} (re-upload them in the app)`);
  console.log("  Next: point the app's environment at the new project and compare the dashboard totals with the last report.");
}

main().catch((error: unknown) => {
  console.error(`\nRestore stopped: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
