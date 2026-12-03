import fs from "node:fs";
import path from "node:path";
import { isTestRunner } from "../../lib/config/test-mode.ts";
import {
  clearTicketsInSupabase,
  syncTicketsFromSupabase,
  upsertTicketToSupabase,
} from "../../lib/backdating/supabase-ticket-sync.ts";

/**
 * RouteX: Finance Backdating Approval Ticket Queue
 *
 * Implements formal ticket request and approval workflow for finance transactions
 * dated older than the rolling 2-working-day editing/recording window.
 */

export type FinanceBackdatingAuditRecorder = (entry: {
  actorId: string;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  changes?: Record<string, unknown>;
}) => void;

let externalAuditRecorder: FinanceBackdatingAuditRecorder | null = null;

export function setFinanceBackdatingTicketAuditRecorder(
  recorder: FinanceBackdatingAuditRecorder | null,
): void {
  externalAuditRecorder = recorder;
}

export type FinanceBackdatingTicketStatus = "pending" | "approved" | "rejected";

export type FinanceBackdatingProposedChange = {
  field: string;
  label: string;
  from: string;
  to: string;
};

export type FinanceBackdatingApprovalTicket = {
  id: string; // e.g. FIN-2026-1001
  expenseId?: string;
  expenseDate: string;
  description: string;
  referenceNumber?: string;
  transactionType?: "Outgoing" | "Incoming";
  amount?: number;
  proposedChanges?: FinanceBackdatingProposedChange[];
  reason: string;
  requestedBy: {
    id: string;
    username: string;
    fullName: string;
    role: string;
  };
  status: FinanceBackdatingTicketStatus;
  createdAt: string;
  updatedAt: string;
  decidedAt?: string;
  decidedBy?: {
    id: string;
    username: string;
    fullName: string;
  };
  decisionNotes?: string;
};

const GLOBAL_FINANCE_TICKETS_KEY = "__routex_finance_backdating_tickets_map__";
const globalStore = globalThis as typeof globalThis & {
  [GLOBAL_FINANCE_TICKETS_KEY]?: Map<string, FinanceBackdatingApprovalTicket>;
};
const ticketsMap =
  globalStore[GLOBAL_FINANCE_TICKETS_KEY] ??
  (globalStore[GLOBAL_FINANCE_TICKETS_KEY] = new Map<string, FinanceBackdatingApprovalTicket>());

const TICKETS_STORE_PATH = path.resolve(
  process.cwd(),
  ".routex-runtime",
  "finance-backdating-tickets.json",
);

function loadPersistedTickets(): boolean {
  if (isTestRunner) return false;
  try {
    if (!fs.existsSync(TICKETS_STORE_PATH)) return false;
    const raw = fs.readFileSync(TICKETS_STORE_PATH, "utf8");
    const parsed = JSON.parse(raw) as FinanceBackdatingApprovalTicket[];
    if (!Array.isArray(parsed)) return false;
    for (const ticket of parsed) {
      if (ticket?.id) ticketsMap.set(ticket.id, ticket);
    }
    return true;
  } catch {
    return false;
  }
}

function savePersistedTickets(): void {
  if (isTestRunner) return;
  try {
    fs.mkdirSync(path.dirname(TICKETS_STORE_PATH), { recursive: true });
    fs.writeFileSync(
      TICKETS_STORE_PATH,
      JSON.stringify(Array.from(ticketsMap.values()), null, 2),
      "utf8",
    );
  } catch {
    // Ignore filesystem errors on read-only runtimes
  }
}

if (!isTestRunner) {
  loadPersistedTickets();
}

export function clearFinanceBackdatingTicketsForTesting(): void {
  ticketsMap.clear();
}

/**
 * Creates a new finance backdating approval request ticket.
 */
export function createFinanceBackdatingTicket(input: {
  expenseId?: string;
  expenseDate: string;
  description: string;
  referenceNumber?: string;
  transactionType?: "Outgoing" | "Incoming";
  amount?: number;
  proposedChanges?: FinanceBackdatingProposedChange[];
  reason: string;
  requestedBy: {
    id: string;
    username: string;
    fullName: string;
    role: string;
  };
}): { ok: true; ticket: FinanceBackdatingApprovalTicket } | { ok: false; message: string } {
  const description = input.description.trim();
  if (!description) {
    return { ok: false, message: "Transaction description is required." };
  }

  const reason = input.reason.trim();
  if (reason.length < 5) {
    return {
      ok: false,
      message: "A documented backdating reason of at least 5 characters is required.",
    };
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.expenseDate) || input.expenseDate < "2024-01-01") {
    return {
      ok: false,
      message: "Transaction date cannot be earlier than company foundation year (2024).",
    };
  }

  const normalizedRef = input.referenceNumber?.trim().toUpperCase();
  const normalizedDesc = description.toLowerCase();

  for (const t of ticketsMap.values()) {
    if (
      t.status === "pending" &&
      t.expenseDate === input.expenseDate &&
      t.requestedBy.username.toLowerCase() === input.requestedBy.username.toLowerCase() &&
      ((normalizedRef && t.referenceNumber?.toUpperCase() === normalizedRef) ||
        t.description.trim().toLowerCase() === normalizedDesc)
    ) {
      return {
        ok: false,
        message: `A pending backdating request already exists for "${description}" on ${input.expenseDate}.`,
      };
    }
  }

  const year = new Date().getFullYear();
  const randomSuffix = Math.floor(1000 + Math.random() * 9000);
  const id = `FIN-${year}-${randomSuffix}`;
  const now = new Date().toISOString();

  const ticket: FinanceBackdatingApprovalTicket = {
    id,
    expenseId: input.expenseId?.trim() || undefined,
    expenseDate: input.expenseDate,
    description,
    referenceNumber: input.referenceNumber?.trim() || undefined,
    transactionType: input.transactionType,
    amount: typeof input.amount === "number" && Number.isFinite(input.amount) ? input.amount : undefined,
    proposedChanges: Array.isArray(input.proposedChanges) && input.proposedChanges.length > 0 ? input.proposedChanges : undefined,
    reason,
    requestedBy: input.requestedBy,
    status: "pending",
    createdAt: now,
    updatedAt: now,
  };

  ticketsMap.set(id, ticket);
  savePersistedTickets();

  externalAuditRecorder?.({
    actorId: input.requestedBy.id,
    actorEmail: `${input.requestedBy.username.toLowerCase()}@routex.local`,
    action: "finance.backdating_ticket_created",
    entityType: "finance",
    entityId: id,
    summary: `Finance backdating ticket ${id} created for "${description}" (Date: ${input.expenseDate}).`,
    changes: {
      ticketId: id,
      expenseDate: input.expenseDate,
      description,
      referenceNumber: ticket.referenceNumber,
      reason,
      requestedBy: input.requestedBy.username,
    },
  });

  return { ok: true, ticket };
}

/**
 * Lists finance backdating tickets with optional filters.
 */
export function listFinanceBackdatingTickets(filter?: {
  status?: FinanceBackdatingTicketStatus;
  username?: string;
}): FinanceBackdatingApprovalTicket[] {
  let list = Array.from(ticketsMap.values());

  if (filter?.status) {
    list = list.filter((t) => t.status === filter.status);
  }
  if (filter?.username) {
    const un = filter.username.trim().toLowerCase();
    list = list.filter((t) => t.requestedBy.username.toLowerCase() === un);
  }

  return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getFinanceBackdatingTicket(
  id: string,
): FinanceBackdatingApprovalTicket | null {
  return ticketsMap.get(id) || null;
}

/**
 * Admin action: approves or rejects a finance backdating ticket.
 */
export function decideFinanceBackdatingTicket(input: {
  ticketId: string;
  decision: "approve" | "reject";
  decisionNotes?: string;
  decidedBy: {
    id: string;
    username: string;
    fullName: string;
  };
}): { ok: true; ticket: FinanceBackdatingApprovalTicket } | { ok: false; message: string } {
  const ticket = ticketsMap.get(input.ticketId);
  if (!ticket) {
    return { ok: false, message: "Backdating ticket not found." };
  }
  if (ticket.status !== "pending") {
    return { ok: false, message: `Ticket ${ticket.id} has already been ${ticket.status}.` };
  }

  const now = new Date().toISOString();
  const nextStatus: FinanceBackdatingTicketStatus =
    input.decision === "approve" ? "approved" : "rejected";

  const updated: FinanceBackdatingApprovalTicket = {
    ...ticket,
    status: nextStatus,
    updatedAt: now,
    decidedAt: now,
    decidedBy: input.decidedBy,
    decisionNotes: input.decisionNotes?.trim() || undefined,
  };

  ticketsMap.set(ticket.id, updated);
  savePersistedTickets();

  externalAuditRecorder?.({
    actorId: input.decidedBy.id,
    actorEmail: `${input.decidedBy.username.toLowerCase()}@routex.local`,
    action: `finance.backdating_ticket_${nextStatus}`,
    entityType: "finance",
    entityId: ticket.id,
    summary: `Finance backdating ticket ${ticket.id} ${nextStatus} by ${input.decidedBy.username} for ${ticket.expenseDate}.`,
    changes: {
      ticketId: ticket.id,
      expenseDate: ticket.expenseDate,
      status: nextStatus,
      decisionNotes: updated.decisionNotes,
    },
  });

  return { ok: true, ticket: updated };
}

export async function clearAllFinanceBackdatingTickets(): Promise<void> {
  ticketsMap.clear();
  savePersistedTickets();
  await clearTicketsInSupabase("finance");
}

export async function syncFinanceTicketsFromSupabase(): Promise<boolean> {
  const synced = await syncTicketsFromSupabase("finance", ticketsMap);
  if (!synced && !isTestRunner) {
    loadPersistedTickets();
  }
  return synced;
}

export async function listFinanceBackdatingTicketsAsync(filter?: {
  status?: FinanceBackdatingTicketStatus;
  username?: string;
}): Promise<FinanceBackdatingApprovalTicket[]> {
  await syncFinanceTicketsFromSupabase();
  return listFinanceBackdatingTickets(filter);
}

export async function createFinanceBackdatingTicketAsync(
  input: Parameters<typeof createFinanceBackdatingTicket>[0],
) {
  await syncFinanceTicketsFromSupabase();
  const result = createFinanceBackdatingTicket(input);
  if (result.ok) {
    await upsertTicketToSupabase("finance", result.ticket);
  }
  return result;
}

export async function decideFinanceBackdatingTicketAsync(
  input: Parameters<typeof decideFinanceBackdatingTicket>[0],
) {
  await syncFinanceTicketsFromSupabase();
  const result = decideFinanceBackdatingTicket(input);
  if (result.ok) {
    await upsertTicketToSupabase("finance", result.ticket);
  }
  return result;
}
export function findApprovedTicketForFinance(params: {
  expenseDate: string;
  ticketId?: string;
  referenceNumber?: string;
  requestedByUsername?: string;
}): FinanceBackdatingApprovalTicket | null {
  if (params.ticketId) {
    const direct = ticketsMap.get(params.ticketId);
    if (direct && direct.status === "approved" && direct.expenseDate === params.expenseDate) {
      return direct;
    }
  }

  const normalizedRef = params.referenceNumber?.trim().toUpperCase();
  const normalizedUser = params.requestedByUsername?.trim().toLowerCase();

  for (const ticket of ticketsMap.values()) {
    if (ticket.status !== "approved" || ticket.expenseDate !== params.expenseDate) {
      continue;
    }
    if (normalizedRef && ticket.referenceNumber?.toUpperCase() === normalizedRef) {
      return ticket;
    }
    if (
      normalizedUser &&
      ticket.requestedBy.username.toLowerCase() === normalizedUser
    ) {
      return ticket;
    }
  }

  return null;
}
