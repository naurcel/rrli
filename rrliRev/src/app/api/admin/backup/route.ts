import { NextResponse } from "next/server";

import { recordAuditEntry } from "@/lib/audit/server-audit-store";
import { verifySuperadminOnly } from "@/lib/auth/server-session";
import { getPublicEnvironment, isSupabaseAdminConfigured } from "@/lib/config/env";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import { backupFilename, collectDatabaseBackup } from "@/features/backup/database-backup";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * GET /api/admin/backup: downloads a full database backup (every table, the login
 * accounts with password hashes, and a list of stored files). Superadmin only.
 * The file contents of stored documents are copied by `npm run db:backup` instead.
 */
export async function GET() {
  const auth = await verifySuperadminOnly();
  if (!auth.ok) {
    return NextResponse.json({ ok: false, code: auth.code, message: auth.message }, { status: auth.status });
  }

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { ok: false, code: "BACKUP_UNAVAILABLE", message: "Backups need the Supabase database; preview mode has nothing to back up." },
      { status: 503 },
    );
  }

  try {
    const backup = await collectDatabaseBackup(createAdminSupabaseClient(), {
      generatedBy: auth.actor.username,
      sourceUrl: getPublicEnvironment().supabaseUrl,
    });
    const filename = backupFilename(backup);

    recordAuditEntry({
      actorId: auth.actor.id,
      actorEmail: auth.actor.email,
      action: "database.backup_downloaded",
      entityType: "database",
      entityId: "full_backup",
      summary: `Superadmin @${auth.actor.username} downloaded a full database backup.`,
      changes: {
        rowCounts: backup.rowCounts,
        userAccounts: backup.auth.users.length,
        passwordsIncluded: backup.auth.passwordsIncluded,
        storedFiles: backup.storage.files.length,
      },
    });

    return new NextResponse(JSON.stringify(backup), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, code: "BACKUP_FAILED", message: error instanceof Error ? error.message : "The backup could not be created." },
      { status: 500 },
    );
  }
}
