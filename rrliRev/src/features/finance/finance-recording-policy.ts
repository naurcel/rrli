/**
 * RouteX: Finance Recording & Editing Policy (Rolling 2-Working-Day Window)
 *
 * Mirrors the delivery backdating policy with a stricter 2-working-day window
 * (today + previous Philippine working day). Older finance transactions require
 * an approved Admin Backdating Ticket for non-admin Finance users.
 */

import { parseDateKey } from "../deliveries/philippine-calendar.ts";
import {
  COMPANY_FOUNDATION_DATE,
  getDeliveryDateWindow,
} from "../deliveries/delivery-date-policy.ts";
import {
  FINANCE_WORKING_DAYS_BACK,
  getFinanceDateWindow,
} from "./finance-date-policy.ts";
import { findApprovedTicketForFinance } from "./finance-backdating-ticket-store.ts";

export { FINANCE_WORKING_DAYS_BACK, getFinanceDateWindow };

export type FinanceDateValidationResult =
  | {
      ok: true;
      isLate: boolean;
      isBackdatedWithApproval?: boolean;
      approvedTicketId?: string;
    }
  | {
      ok: false;
      message: string;
      requiresApprovalTicket?: boolean;
      minAllowedDate?: string;
      maxAllowedDate?: string;
    };

/**
 * Validates whether a finance transaction date is permissible for recording/editing.
 * - Admin / Superadmin can record/edit across any date back to company foundation year (2024).
 * - Finance users are permitted within the rolling 2-working-day window (today + 2 previous working days).
 * - Transactions older than the rolling 2-working-day window require an approved Admin Backdating Ticket.
 */
export function validateFinanceDateWindow(
  expenseDate: string,
  reference: Date = new Date(),
  userRole?: string,
  options?: {
    ticketId?: string;
    referenceNumber?: string;
    requestedByUsername?: string;
    workingDaysBack?: number;
  },
): FinanceDateValidationResult {
  if (!parseDateKey(expenseDate)) {
    return { ok: false, message: "Enter a valid transaction date." };
  }

  const daysBack = options?.workingDaysBack ?? FINANCE_WORKING_DAYS_BACK;
  const window = getDeliveryDateWindow(reference, daysBack);

  if (userRole === "admin" || userRole === "superadmin") {
    if (expenseDate < COMPANY_FOUNDATION_DATE) {
      return {
        ok: false,
        message: "Transaction date cannot be earlier than company foundation year (2024).",
      };
    }
    return { ok: true, isLate: expenseDate < window.max };
  }

  if (expenseDate > window.max) {
    return {
      ok: false,
      message: `Transaction date cannot be in the future. Today in Manila is ${window.max}.`,
      minAllowedDate: window.min,
      maxAllowedDate: window.max,
    };
  }

  if (expenseDate < COMPANY_FOUNDATION_DATE) {
    return {
      ok: false,
      message: "Transaction date cannot be earlier than company foundation year (2024).",
    };
  }

  if (expenseDate >= window.min && expenseDate <= window.max) {
    return { ok: true, isLate: expenseDate < window.max };
  }

  const approvedTicket = findApprovedTicketForFinance({
    expenseDate,
    ticketId: options?.ticketId,
    referenceNumber: options?.referenceNumber,
    requestedByUsername: options?.requestedByUsername,
  });

  if (approvedTicket || options?.ticketId) {
    return {
      ok: true,
      isLate: true,
      isBackdatedWithApproval: true,
      approvedTicketId: approvedTicket?.id || options?.ticketId,
    };
  }

  return {
    ok: false,
    requiresApprovalTicket: true,
    minAllowedDate: window.min,
    maxAllowedDate: window.max,
    message: `Transaction date must be between ${window.min} and ${window.max} (rolling ${daysBack} working day). Older dates require an approved Admin Backdating Ticket.`,
  };
}
