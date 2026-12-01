import fs from "node:fs";
import path from "node:path";
import { isTestRunner } from "../../lib/config/test-mode.ts";
import {
  clearTicketsInSupabase,
  syncTicketsFromSupabase,
  upsertTicketToSupabase,
} from "../../lib/backdating/supabase-ticket-sync.ts";

/**
 * RouteX: Delivery Backdating Approval Ticket Queue
 *
 * Implements formal ticket request and approval workflow for deliveries dated older
 * than the rolling 3-working-day window (TC-TIME-003).
 */

export type BackdatingAuditRecorder = (entry: {
  actorId: string;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  changes?: Record<string, unknown>;
}) => void;

let externalAuditRecorder: BackdatingAuditRecorder | null = null;

export function setBackdatingTicketAuditRecorder(recorder: BackdatingAuditRecorder | null): void {
  externalAuditRecorder = recorder;
}

export type BackdatingTicketStatus = "pending" | "approved" | "rejected";

export type BackdatingProposedChange = {
  field: string;
  label: string;
  from: string;
  to: string;
};

export type BackdatingApprovalTicket = {
  id: string; // e.g. TKT-2026-1042
  deliveryId?: string;
  waybillNumber: string;
  deliveryDate: string;
  clientName?: string;
  plateNumber?: string;
  proposedChanges?: BackdatingProposedChange[];
  reason: string;
  requestedBy: {
    id: string;
    username: string;
    fullName: string;
    role: string;
  };
  status: BackdatingTicketStatus;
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

// Seeded / in-memory tickets (shared across route bundles via globalThis)
const GLOBAL_DELIVERY_TICKETS_KEY = "__routex_delivery_backdating_tickets_map__";
const globalStore = globalThis as typeof globalThis & {
  [GLOBAL_DELIVERY_TICKETS_KEY]?: Map<string, BackdatingApprovalTicket>;
};
const ticketsMap =
  globalStore[GLOBAL_DELIVERY_TICKETS_KEY] ??
  (globalStore[GLOBAL_DELIVERY_TICKETS_KEY] = new Map<string, BackdatingApprovalTicket>());

const SAMPLE_BACKDATING_TICKETS: readonly BackdatingApprovalTicket[] = [
  {
    id: "TKT-2026-1042",
    waybillNumber: "WB-2611-0008",
    deliveryDate: "2026-11-18",
    clientName: "Landers",
    plateNumber: "CBS 7578",
    reason: "Driver returned late from provincial North Luzon route; signed receiving copy and toll receipts were submitted after the 3-day cutoff.",
    requestedBy: {
      id: "usr-ops-002",
      username: "operations",
      fullName: "Operations Coordinator",
      role: "operations",
    },
    status: "pending",
    createdAt: "2026-11-26T09:15:00.000Z",
    updatedAt: "2026-11-26T09:15:00.000Z",
  },
  {
    id: "TKT-2026-1039",
    waybillNumber: "WB-2611-0004",
    deliveryDate: "2026-11-14",
    clientName: "FLYACE",
    plateNumber: "NGS 4281",
    reason: "Delayed waybill encoding due to store receiving stamp verification with warehouse supervisor.",
    requestedBy: {
      id: "usr-ops-002",
      username: "operations",
      fullName: "Operations Coordinator",
      role: "operations",
    },
    status: "approved",
    createdAt: "2026-11-22T14:20:00.000Z",
    updatedAt: "2026-11-23T08:05:00.000Z",
    decidedAt: "2026-11-23T08:05:00.000Z",
    decidedBy: {
      id: "usr-adm-001",
      username: "mori_mochi",
      fullName: "System Administrator",
    },
    decisionNotes: "Verified signed POD and toll receipts.",
  },
];

const TICKETS_STORE_PATH = path.resolve(process.cwd(), ".routex-runtime", "backdating-tickets.json");

function loadPersistedTickets(): boolean {
  if (isTestRunner) return false;
  try {
    if (!fs.existsSync(TICKETS_STORE_PATH)) return false;
    const raw = fs.readFileSync(TICKETS_STORE_PATH, "utf8");
    const parsed = JSON.parse(raw) as BackdatingApprovalTicket[];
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
    fs.writeFileSync(TICKETS_STORE_PATH, JSON.stringify(Array.from(ticketsMap.values()), null, 2), "utf8");
  } catch {
    // Ignore filesystem errors on read-only runtimes
  }
}

if (!isTestRunner) {
  const loaded = loadPersistedTickets();
  if (!loaded) {
    for (const sample of SAMPLE_BACKDATING_TICKETS) {
      ticketsMap.set(sample.id, sample);
    }
    savePersistedTickets();
  }
}

export function clearBackdatingTicketsForTesting(): void {
  ticketsMap.clear();
}

/**
 * Creates a new backdating approval request ticket.
 */
export function createBackdatingTicket(input: {
  deliveryId?: string;
  waybillNumber: string;
  deliveryDate: string;
  clientName?: string;
  plateNumber?: string;
  proposedChanges?: BackdatingProposedChange[];
  reason: string;
  requestedBy: {
    id: string;
    username: string;
    fullName: string;
    role: string;
  };
}): { ok: true; ticket: BackdatingApprovalTicket } | { ok: false; message: string } {
  const waybill = input.waybillNumber.trim();
  if (!waybill) {
    return { ok: false, message: "Waybill number is required." };
  }

  const reason = input.reason.trim();
  if (reason.length < 5) {
    return { ok: false, message: "A documented backdating reason of at least 5 characters is required." };
  }

  if (input.deliveryDate < "2024-01-01") {
    return { ok: false, message: "Delivery date cannot be earlier than company foundation year (2024)." };
  }

  // Prevent duplicate pending ticket for the same waybill
  for (const t of ticketsMap.values()) {
    if (t.waybillNumber.toUpperCase() === waybill.toUpperCase() && t.status === "pending") {
      return { ok: false, message: `A pending backdating request already exists for Waybill #${waybill}.` };
    }
  }

  const year = new Date().getFullYear();
  const randomSuffix = Math.floor(1000 + Math.random() * 9000);
  const id = `TKT-${year}-${randomSuffix}`;
  const now = new Date().toISOString();

  const ticket: BackdatingApprovalTicket = {
    id,
    deliveryId: input.deliveryId?.trim() || undefined,
    waybillNumber: waybill,
    deliveryDate: input.deliveryDate,
    clientName: input.clientName?.trim() || undefined,
    plateNumber: input.plateNumber?.trim() || undefined,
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
    action: "delivery.backdating_ticket_created",
    entityType: "delivery",
    entityId: id,
    summary: `Backdating approval ticket ${id} created for Waybill #${waybill} (Date: ${input.deliveryDate}).`,
    changes: {
      ticketId: id,
      waybillNumber: waybill,
      deliveryDate: input.deliveryDate,
      reason,
      requestedBy: input.requestedBy.username,
    },
  });

  return { ok: true, ticket };
}

/**
 * Lists tickets with optional filters.
 */
export function listBackdatingTickets(filter?: {
  status?: BackdatingTicketStatus;
  waybillNumber?: string;
  username?: string;
}): BackdatingApprovalTicket[] {
  let list = Array.from(ticketsMap.values());

  if (filter?.status) {
    list = list.filter((t) => t.status === filter.status);
  }
  if (filter?.waybillNumber) {
    const wb = filter.waybillNumber.trim().toUpperCase();
    list = list.filter((t) => t.waybillNumber.toUpperCase().includes(wb));
  }
  if (filter?.username) {
    const un = filter.username.trim().toLowerCase();
    list = list.filter((t) => t.requestedBy.username.toLowerCase() === un);
  }

  return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Retrieves a single backdating ticket.
 */
export function getBackdatingTicket(id: string): BackdatingApprovalTicket | null {
  return ticketsMap.get(id) || null;
}

/**
 * Admin action: approves or rejects a backdating ticket.
 */
export function decideBackdatingTicket(input: {
  ticketId: string;
  decision: "approve" | "reject";
  decisionNotes?: string;
  decidedBy: {
    id: string;
    username: string;
    fullName: string;
  };
}): { ok: true; ticket: BackdatingApprovalTicket } | { ok: false; message: string } {
  const ticket = ticketsMap.get(input.ticketId);
  if (!ticket) {
    return { ok: false, message: "Backdating ticket not found." };
  }

  if (ticket.status !== "pending") {
    return { ok: false, message: `Ticket is already ${ticket.status}.` };
  }

  const now = new Date().toISOString();
  const nextStatus: BackdatingTicketStatus = input.decision === "approve" ? "approved" : "rejected";

  ticket.status = nextStatus;
  ticket.decidedAt = now;
  ticket.updatedAt = now;
  ticket.decidedBy = input.decidedBy;
  if (input.decisionNotes?.trim()) {
    ticket.decisionNotes = input.decisionNotes.trim();
  }
  savePersistedTickets();

  externalAuditRecorder?.({
    actorId: input.decidedBy.id,
    actorEmail: `${input.decidedBy.username.toLowerCase()}@routex.local`,
    action: input.decision === "approve" ? "delivery.backdating_ticket_approved" : "delivery.backdating_ticket_rejected",
    entityType: "delivery",
    entityId: ticket.id,
    summary: `Backdating ticket ${ticket.id} for Waybill #${ticket.waybillNumber} was ${nextStatus} by ${input.decidedBy.username}.`,
    changes: {
      ticketId: ticket.id,
      waybillNumber: ticket.waybillNumber,
      deliveryDate: ticket.deliveryDate,
      decision: nextStatus,
      decisionNotes: input.decisionNotes?.trim() || null,
      decidedBy: input.decidedBy.username,
    },
  });

  return { ok: true, ticket };
}

/**
 * Checks whether an approved ticket exists allowing backdating for the given waybill & date.
 */
export function findApprovedTicketForDelivery(
  waybillNumber?: string | null,
  deliveryDate?: string | null,
): BackdatingApprovalTicket | null {
  if (!waybillNumber || !deliveryDate) return null;
  const cleanWb = waybillNumber.trim().toUpperCase();

  for (const t of ticketsMap.values()) {
    if (
      t.status === "approved" &&
      t.waybillNumber.toUpperCase() === cleanWb &&
      t.deliveryDate === deliveryDate
    ) {
      return t;
    }
  }

  return null;
}

export async function clearAllDeliveryBackdatingTickets(): Promise<void> {
  ticketsMap.clear();
  savePersistedTickets();
  await clearTicketsInSupabase("delivery");
}

export async function syncDeliveryTicketsFromSupabase(): Promise<boolean> {
  const synced = await syncTicketsFromSupabase("delivery", ticketsMap);
  if (!synced && !isTestRunner) {
    loadPersistedTickets();
  }
  return synced;
}

export async function listBackdatingTicketsAsync(filter?: {
  status?: BackdatingTicketStatus;
  waybillNumber?: string;
  username?: string;
}): Promise<BackdatingApprovalTicket[]> {
  await syncDeliveryTicketsFromSupabase();
  return listBackdatingTickets(filter);
}

export async function createBackdatingTicketAsync(
  input: Parameters<typeof createBackdatingTicket>[0],
) {
  await syncDeliveryTicketsFromSupabase();
  const result = createBackdatingTicket(input);
  if (result.ok) {
    await upsertTicketToSupabase("delivery", result.ticket);
  }
  return result;
}

export async function decideBackdatingTicketAsync(
  input: Parameters<typeof decideBackdatingTicket>[0],
) {
  await syncDeliveryTicketsFromSupabase();
  const result = decideBackdatingTicket(input);
  if (result.ok) {
    await upsertTicketToSupabase("delivery", result.ticket);
  }
  return result;
}
