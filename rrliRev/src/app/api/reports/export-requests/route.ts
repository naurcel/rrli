import { NextResponse } from "next/server";

import { recordAuditEntry } from "@/lib/audit/server-audit-store";
import { verifyServerPermission, type AuthenticatedActor } from "@/lib/auth/server-session";
import {
  applyDataExportDecision,
  buildDataExportRequest,
  canAccessDataExportTab,
  canApproveDataExports,
  canDownloadExportRequest,
  canRequestDataExports,
  DATA_EXPORT_REASON_MIN_LENGTH,
  isDataExportPackageType,
} from "@/features/reports/data-export-engine";
import {
  DataExportStoreUnavailableError,
  getDataExportRequest,
  insertDataExportRequest,
  listDataExportRequests,
  saveDataExportDecision,
} from "@/features/reports/server/data-export-request-store";

export const dynamic = "force-dynamic";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function fail(status: number, message: string, code?: string) {
  return NextResponse.json({ ok: false, code, message }, { status });
}

function storeError(error: unknown) {
  if (error instanceof DataExportStoreUnavailableError) {
    return fail(503, error.message, "EXPORT_REQUESTS_UNAVAILABLE");
  }
  throw error;
}

async function authenticate() {
  const auth = await verifyServerPermission("settings:view");
  if (!auth.ok) {
    return { response: fail(auth.status, auth.message, auth.code) } as const;
  }
  if (!canAccessDataExportTab(auth.actor)) {
    return { response: fail(403, "You do not have access to data exports.", "FORBIDDEN") } as const;
  }
  return { actor: auth.actor } as const;
}

function audit(actor: AuthenticatedActor, action: string, entityId: string, summary: string, changes?: Record<string, unknown>) {
  recordAuditEntry({
    actorId: actor.id,
    actorEmail: actor.email,
    action,
    entityType: "data_export_request",
    entityId,
    summary,
    changes,
  });
}

/** Admins see every request; everyone else sees only their own. */
export async function GET() {
  const auth = await authenticate();
  if ("response" in auth) return auth.response;
  const { actor } = auth;

  try {
    const requests = await listDataExportRequests(
      canApproveDataExports(actor) ? undefined : { requestedByUserId: actor.id },
    );
    return NextResponse.json({ ok: true, requests });
  } catch (error) {
    return storeError(error);
  }
}

export async function POST(request: Request) {
  const auth = await authenticate();
  if ("response" in auth) return auth.response;
  const { actor } = auth;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const action = typeof body?.action === "string" ? body.action : "";

  try {
    if (action === "create") {
      if (!canRequestDataExports(actor)) {
        return fail(403, "Only Operations and Finance accounts submit export requests; Admins download directly.", "FORBIDDEN");
      }
      const packageType = body?.packageType;
      const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
      const dateFrom = body?.dateFrom ?? null;
      const dateTo = body?.dateTo ?? null;
      const periodLabel = typeof body?.periodLabel === "string" ? body.periodLabel.trim().slice(0, 120) : "";

      if (!isDataExportPackageType(packageType)) {
        return fail(400, "Unknown export package.");
      }
      if (reason.length < DATA_EXPORT_REASON_MIN_LENGTH || reason.length > 1000) {
        return fail(400, `Please enter a reason between ${DATA_EXPORT_REASON_MIN_LENGTH} and 1000 characters.`);
      }
      if (
        (dateFrom !== null && (typeof dateFrom !== "string" || !ISO_DATE.test(dateFrom))) ||
        (dateTo !== null && (typeof dateTo !== "string" || !ISO_DATE.test(dateTo))) ||
        (dateFrom && dateTo && dateFrom > dateTo)
      ) {
        return fail(400, "Invalid date range.");
      }
      if (!periodLabel) {
        return fail(400, "A period label is required.");
      }

      const created = buildDataExportRequest({
        id: `exp-req-${crypto.randomUUID()}`,
        now: new Date().toISOString(),
        packageType,
        requestedBy: { id: actor.id, username: actor.username, fullName: actor.fullName, role: actor.role },
        reason,
        dateFrom: dateFrom as string | null,
        dateTo: dateTo as string | null,
        periodLabel,
      });
      await insertDataExportRequest(created);
      audit(actor, "data_export.requested", created.id, `@${actor.username} requested ${created.packageLabel} for ${created.periodLabel}.`, {
        packageType: created.packageType,
        dateFrom: created.dateFrom,
        dateTo: created.dateTo,
      });
      return NextResponse.json({ ok: true, request: created }, { status: 201 });
    }

    if (action === "decide") {
      if (!canApproveDataExports(actor)) {
        return fail(403, "Only Admins can approve or reject export requests.", "FORBIDDEN");
      }
      const requestId = typeof body?.requestId === "string" ? body.requestId : "";
      const decision = body?.decision;
      if (!requestId || (decision !== "approved" && decision !== "rejected")) {
        return fail(400, "Request ID and a decision ('approved' or 'rejected') are required.");
      }
      const existing = await getDataExportRequest(requestId);
      if (!existing) {
        return fail(404, "Export request not found.");
      }
      const result = applyDataExportDecision(existing, {
        decision,
        reviewerUsername: actor.username,
        reviewNotes: typeof body?.reviewNotes === "string" ? body.reviewNotes.slice(0, 1000) : null,
        now: new Date().toISOString(),
      });
      if (!result.ok) {
        return fail(409, result.message, "ALREADY_DECIDED");
      }
      const saved = await saveDataExportDecision(result.request);
      if (!saved) {
        return fail(409, "Another Admin already decided this request.", "ALREADY_DECIDED");
      }
      audit(actor, `data_export.${decision}`, requestId, `@${actor.username} ${decision} ${existing.packageLabel} for @${existing.requestedByUsername}.`, {
        reviewNotes: result.request.reviewNotes,
      });
      return NextResponse.json({ ok: true, request: result.request });
    }

    if (action === "download") {
      const requestId = typeof body?.requestId === "string" ? body.requestId : "";
      const existing = requestId ? await getDataExportRequest(requestId) : null;
      if (!existing) {
        return fail(404, "Export request not found.");
      }
      if (!canDownloadExportRequest(existing, actor)) {
        return fail(403, "Only the person who requested this export can download it, after Admin approval.", "FORBIDDEN");
      }
      audit(actor, "data_export.downloaded", existing.id, `@${actor.username} downloaded ${existing.packageLabel} for ${existing.periodLabel}.`);
      return NextResponse.json({ ok: true, request: existing });
    }

    return fail(400, "Unsupported action.");
  } catch (error) {
    return storeError(error);
  }
}
