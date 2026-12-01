import { NextResponse } from "next/server";

import {
  createFinanceBackdatingTicketAsync,
  decideFinanceBackdatingTicketAsync,
  listFinanceBackdatingTicketsAsync,
  setFinanceBackdatingTicketAuditRecorder,
  type FinanceBackdatingTicketStatus,
} from "@/features/finance/finance-backdating-ticket-store";
import { recordAuditEntry } from "@/lib/audit/server-audit-store";
import { verifyServerPermission } from "@/lib/auth/server-session";

export const dynamic = "force-dynamic";

setFinanceBackdatingTicketAuditRecorder(recordAuditEntry);

export async function GET(request: Request) {
  const auth = await verifyServerPermission("finance:manage");
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, code: auth.code, message: auth.message },
      { status: auth.status },
    );
  }

  const { searchParams } = new URL(request.url);
  const statusParam = searchParams.get("status") as FinanceBackdatingTicketStatus | null;

  const isAdminOrSuperadmin =
    auth.actor.isSuperadmin ||
    auth.actor.role === "admin" ||
    auth.actor.roles.includes("admin");
  const tickets = await listFinanceBackdatingTicketsAsync({
    status: statusParam || undefined,
    username: isAdminOrSuperadmin ? undefined : auth.actor.username,
  });

  return NextResponse.json({ ok: true, tickets });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const action = typeof body?.action === "string" ? body.action : "create";

  if (action === "create") {
    const auth = await verifyServerPermission("finance:manage");
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, code: auth.code, message: auth.message },
        { status: auth.status },
      );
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
          message:
            "Admins and Superadmins cannot submit backdating requests; record or edit backdated transactions directly.",
        },
        { status: 403 },
      );
    }

    const { expenseId, expenseDate, description, referenceNumber, transactionType, amount, proposedChanges, reason } =
      body ?? {};
    if (!expenseDate || !description || !reason) {
      return NextResponse.json(
        {
          ok: false,
          message: "Transaction date, description, and documented reason are required.",
        },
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
          .slice(0, 20)
      : undefined;

    const result = await createFinanceBackdatingTicketAsync({
      expenseId: typeof expenseId === "string" ? expenseId : undefined,
      expenseDate: String(expenseDate),
      description: String(description),
      referenceNumber: typeof referenceNumber === "string" ? referenceNumber : undefined,
      transactionType:
        transactionType === "Incoming" || transactionType === "Outgoing"
          ? transactionType
          : undefined,
      amount: typeof amount === "number" ? amount : Number(amount) || undefined,
      proposedChanges: sanitizedChanges,
      reason: String(reason),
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
        {
          ok: false,
          code: "FORBIDDEN",
          message: "Only System Administrators can approve or reject finance backdating requests.",
        },
        { status: 403 },
      );
    }

    const { ticketId, decision, decisionNotes } = body ?? {};
    if (!ticketId || (decision !== "approve" && decision !== "reject")) {
      return NextResponse.json(
        { ok: false, message: "Valid ticketId and decision ('approve' or 'reject') are required." },
        { status: 400 },
      );
    }

    const result = await decideFinanceBackdatingTicketAsync({
      ticketId: String(ticketId),
      decision,
      decisionNotes: typeof decisionNotes === "string" ? decisionNotes : undefined,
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

  return NextResponse.json({ ok: false, message: "Invalid action." }, { status: 400 });
}
