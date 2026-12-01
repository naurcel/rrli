import { NextResponse } from "next/server";

import { verifyServerPermission } from "@/lib/auth/server-session";
import { recordAuditEntry } from "@/lib/audit/server-audit-store";
import {
  createBackdatingTicketAsync,
  decideBackdatingTicketAsync,
  listBackdatingTicketsAsync,
  setBackdatingTicketAuditRecorder,
  type BackdatingTicketStatus,
} from "@/features/deliveries/delivery-backdating-ticket-store";

export const dynamic = "force-dynamic";

// Ensure backdating audit events are logged to the server audit store
setBackdatingTicketAuditRecorder(recordAuditEntry);

export async function GET(request: Request) {
  const auth = await verifyServerPermission("deliveries:edit");
  if (!auth.ok) {
    return NextResponse.json({ ok: false, code: auth.code, message: auth.message }, { status: auth.status });
  }

  const { searchParams } = new URL(request.url);
  const statusParam = searchParams.get("status") as BackdatingTicketStatus | null;
  const waybillParam = searchParams.get("waybillNumber");

  const isAdminOrSuperadmin =
    auth.actor.isSuperadmin ||
    auth.actor.role === "admin" ||
    auth.actor.roles.includes("admin");
  const tickets = await listBackdatingTicketsAsync({
    status: statusParam || undefined,
    waybillNumber: waybillParam || undefined,
    username: isAdminOrSuperadmin ? undefined : auth.actor.username,
  });

  return NextResponse.json({ ok: true, tickets });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const action = typeof body?.action === "string" ? body.action : "create";

  if (action === "create") {
    const auth = await verifyServerPermission("deliveries:edit");
    if (!auth.ok) {
      return NextResponse.json({ ok: false, code: auth.code, message: auth.message }, { status: auth.status });
    }
    if (
      auth.actor.isSuperadmin ||
      auth.actor.role === "admin" ||
      auth.actor.roles.includes("admin")
    ) {
      return NextResponse.json(
        {
          ok: false,
          code: "FORBIDDEN",
          message: "Admins and Superadmins cannot submit backdating requests; record or edit backdated deliveries directly.",
        },
        { status: 403 },
      );
    }

    const { deliveryId, waybillNumber, deliveryDate, clientName, plateNumber, proposedChanges, reason } = body ?? {};
    if (!waybillNumber || !deliveryDate || !reason) {
      return NextResponse.json(
        { ok: false, message: "Waybill number, delivery date, and documented reason are required." },
        { status: 400 },
      );
    }

    const sanitizedChanges = Array.isArray(proposedChanges)
      ? proposedChanges
          .filter(
            (c: unknown): c is { field: string; label: string; from: string; to: string } =>
              Boolean(
                c &&
                  typeof c === "object" &&
                  typeof (c as { label?: unknown }).label === "string" &&
                  typeof (c as { from?: unknown }).from === "string" &&
                  typeof (c as { to?: unknown }).to === "string",
              ),
          )
          .slice(0, 25)
      : undefined;

    const result = await createBackdatingTicketAsync({
      deliveryId: typeof deliveryId === "string" ? deliveryId : undefined,
      waybillNumber,
      deliveryDate,
      clientName,
      plateNumber,
      proposedChanges: sanitizedChanges,
      reason,
      requestedBy: {
        id: auth.actor.id,
        username: auth.actor.username,
        fullName: auth.actor.fullName,
        role: auth.actor.role,
      },
    });

    if (!result.ok) {
      return NextResponse.json({ ok: false, message: result.message }, { status: 400 });
    }

    return NextResponse.json({ ok: true, ticket: result.ticket }, { status: 201 });
  }

  if (action === "decide") {
    const auth = await verifyServerPermission("users:manage");
    const isAdminOrSuperadmin =
      auth.ok &&
      (auth.actor.isSuperadmin ||
        auth.actor.role === "admin" ||
        auth.actor.roles.includes("admin"));
    if (!isAdminOrSuperadmin) {
      return NextResponse.json(
        { ok: false, code: "FORBIDDEN", message: "Only System Administrators can approve or reject backdating requests." },
        { status: 403 },
      );
    }

    const { ticketId, decision, decisionNotes } = body ?? {};
    if (!ticketId || (decision !== "approve" && decision !== "reject")) {
      return NextResponse.json(
        { ok: false, message: "Request ID and decision ('approve' or 'reject') are required." },
        { status: 400 },
      );
    }

    const result = await decideBackdatingTicketAsync({
      ticketId,
      decision,
      decisionNotes,
      decidedBy: {
        id: auth.actor.id,
        username: auth.actor.username,
        fullName: auth.actor.fullName,
      },
    });

    if (!result.ok) {
      return NextResponse.json({ ok: false, message: result.message }, { status: 400 });
    }

    return NextResponse.json({ ok: true, ticket: result.ticket });
  }

  return NextResponse.json({ ok: false, message: "Unsupported action." }, { status: 400 });
}
