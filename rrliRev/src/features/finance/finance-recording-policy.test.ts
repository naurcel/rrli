import assert from "node:assert/strict";
import test from "node:test";

import {
  clearFinanceBackdatingTicketsForTesting,
  createFinanceBackdatingTicket,
  decideFinanceBackdatingTicket,
} from "./finance-backdating-ticket-store.ts";
import { validateFinanceDateWindow } from "./finance-recording-policy.ts";

test("Finance recording policy: allows today and 2 working days back for finance role, blocks older dates without ticket", () => {
  clearFinanceBackdatingTicketsForTesting();
  // Wednesday, 2026-11-25 Manila time
  const ref = new Date("2026-11-25T10:00:00+08:00");

  // Same day (today) -> allowed
  const todayRes = validateFinanceDateWindow("2026-11-25", ref, "finance");
  assert.equal(todayRes.ok, true);

  // 1 working day back (Tuesday 2026-11-24) -> allowed
  const yesterdayRes = validateFinanceDateWindow("2026-11-24", ref, "finance");
  assert.equal(yesterdayRes.ok, true);

  // 2 working days back (Monday 2026-11-23) -> allowed
  const twoBackRes = validateFinanceDateWindow("2026-11-23", ref, "finance");
  assert.equal(twoBackRes.ok, true);

  // 3 working days back skips the weekend (Friday 2026-11-20) -> blocked without approved ticket
  const olderRes = validateFinanceDateWindow("2026-11-20", ref, "finance");
  assert.equal(olderRes.ok, false);
  if (!olderRes.ok) {
    assert.equal(olderRes.requiresApprovalTicket, true);
  }

  // Admin can record/edit older dates directly back to 2024
  const adminRes = validateFinanceDateWindow("2026-11-10", ref, "admin");
  assert.equal(adminRes.ok, true);
});

test("Finance recording policy: approved backdating ticket unlocks older date for requesting finance user", () => {
  clearFinanceBackdatingTicketsForTesting();
  const ref = new Date("2026-11-25T10:00:00+08:00");

  const created = createFinanceBackdatingTicket({
    expenseDate: "2026-11-18",
    description: "Office Supplies",
    reason: "Late receipt submission from supplier.",
    requestedBy: {
      id: "usr-fin-001",
      username: "finance",
      fullName: "Finance Officer",
      role: "finance",
    },
  });
  assert.equal(created.ok, true);
  if (!created.ok) return;

  // Still pending -> still blocked
  const whilePending = validateFinanceDateWindow("2026-11-18", ref, "finance", {
    requestedByUsername: "finance",
  });
  assert.equal(whilePending.ok, false);

  // Admin approves
  const decided = decideFinanceBackdatingTicket({
    ticketId: created.ticket.id,
    decision: "approve",
    decidedBy: {
      id: "usr-adm-001",
      username: "admin",
      fullName: "Admin",
    },
  });
  assert.equal(decided.ok, true);

  // Now allowed for finance user
  const afterApproval = validateFinanceDateWindow("2026-11-18", ref, "finance", {
    requestedByUsername: "finance",
  });
  assert.equal(afterApproval.ok, true);
  if (afterApproval.ok) {
    assert.equal(afterApproval.isBackdatedWithApproval, true);
    assert.equal(afterApproval.approvedTicketId, created.ticket.id);
  }
});
