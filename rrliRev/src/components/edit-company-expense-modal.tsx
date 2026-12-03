"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import {
  type CompanyExpense,
  type FinanceTransactionType,
  type ValidatedCompanyExpense,
  validateCompanyExpenseInput,
} from "@/features/finance/company-expense-domain";
import {
  handlePositiveDecimalKeyDown,
  sanitizePositiveDecimalInput,
} from "@/features/deliveries/delivery-input-utils";
import { SingleDatePicker } from "@/components/single-date-picker";
import { formatPeso } from "@/lib/format";

export function EditCompanyExpenseModal({
  expense,
  pending,
  isAdmin = true,
  financeWindowMin,
  onClose,
  onSave,
  onSendBackdatingRequest,
}: {
  expense: CompanyExpense | null;
  pending: boolean;
  isAdmin?: boolean;
  financeWindowMin?: string;
  onClose: () => void;
  onSave: (id: string, data: ValidatedCompanyExpense) => Promise<void>;
  onSendBackdatingRequest?: (payload: {
    expenseId: string;
    expenseDate: string;
    description: string;
    amount: number;
    transactionType: FinanceTransactionType;
    referenceNumber?: string;
    proposedChanges: Array<{ field: string; label: string; from: string; to: string }>;
    reason: string;
  }) => Promise<void>;
}) {
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [expenseDate, setExpenseDate] = useState("");
  const [notes, setNotes] = useState("");
  const [transactionType, setTransactionType] = useState<FinanceTransactionType>("Outgoing");
  const [editReason, setEditReason] = useState("");
  const [sendingRequest, setSendingRequest] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (expense) {
      setDescription(expense.description || (expense.transactionType === "Incoming" ? "Total Company Revenue" : "Total Company Expenses"));
      setAmount(expense.amount.toString());
      setExpenseDate(expense.expenseDate);
      setNotes(expense.notes || "");
      setTransactionType(expense.transactionType || "Outgoing");
      setEditReason("");
      setSendingRequest(false);
      setErrorMessage(null);
    }
  }, [expense]);

  useEffect(() => {
    if (!expense) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !pending) {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [expense, pending, onClose]);

  useEffect(() => {
    if (!expense) return;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, [expense]);

  if (!expense || typeof document === "undefined") return null;

  const isOutsideEditWindow = Boolean(
    !isAdmin &&
      financeWindowMin &&
      onSendBackdatingRequest &&
      ((expense.expenseDate && expense.expenseDate < financeWindowMin) ||
        (expenseDate && expenseDate < financeWindowMin)),
  );
  const isBusy = pending || sendingRequest;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage(null);

    const validation = validateCompanyExpenseInput({
      description,
      amount,
      expenseDate,
      category: transactionType === "Incoming" ? "Company Revenue" : "Company Expenses",
      notes,
      transactionType,
    });

    if (!validation.success) {
      setErrorMessage(validation.errors[0]);
      return;
    }

    if (isOutsideEditWindow && onSendBackdatingRequest) {
      if (editReason.trim().length < 5) {
        setErrorMessage("Please provide a documented reason for this backdating edit request (at least 5 characters).");
        return;
      }
      const proposedChanges: Array<{ field: string; label: string; from: string; to: string }> = [];
      if (validation.data.expenseDate !== expense!.expenseDate) {
        proposedChanges.push({
          field: "expenseDate",
          label: "Date",
          from: expense!.expenseDate,
          to: validation.data.expenseDate,
        });
      }
      if ((validation.data.transactionType ?? "Outgoing") !== (expense!.transactionType ?? "Outgoing")) {
        proposedChanges.push({
          field: "transactionType",
          label: "Type",
          from: expense!.transactionType ?? "Outgoing",
          to: validation.data.transactionType ?? "Outgoing",
        });
      }
      if (validation.data.amount !== expense!.amount) {
        proposedChanges.push({
          field: "amount",
          label: "Amount",
          from: formatPeso(expense!.amount),
          to: formatPeso(validation.data.amount),
        });
      }
      if (validation.data.description !== expense!.description) {
        proposedChanges.push({
          field: "description",
          label: "Description",
          from: expense!.description || "—",
          to: validation.data.description,
        });
      }
      if ((validation.data.notes || "") !== (expense!.notes || "")) {
        proposedChanges.push({
          field: "notes",
          label: "Notes / Ref",
          from: expense!.notes || "—",
          to: validation.data.notes || "—",
        });
      }
      if (proposedChanges.length === 0) {
        proposedChanges.push({
          field: "edit",
          label: "Transaction Edit",
          from: `${expense!.description} (${formatPeso(expense!.amount)})`,
          to: "Updated transaction details",
        });
      }

      try {
        setSendingRequest(true);
        await onSendBackdatingRequest({
          expenseId: expense!.id,
          expenseDate: validation.data.expenseDate,
          description: validation.data.description,
          amount: validation.data.amount,
          transactionType: validation.data.transactionType ?? "Outgoing",
          referenceNumber: validation.data.notes || undefined,
          proposedChanges,
          reason: editReason.trim(),
        });
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : "Failed to send backdating edit request.",
        );
      } finally {
        setSendingRequest(false);
      }
      return;
    }

    try {
      await onSave(expense!.id, validation.data);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to save company expense changes.",
      );
    }
  }

  return createPortal(
    <div
      className="routex-dialog-layer"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-expense-modal-title"
      style={{ zIndex: 1000 }}
    >
      <div className="routex-dialog-backdrop" onClick={() => !pending && onClose()} />
      <div
        className="routex-dialog finance-expense-dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="routex-dialog-header">
          <div>
            <h2 id="edit-expense-modal-title">
              {transactionType === "Incoming" ? "Edit Company Revenue" : "Edit Company Expense"}
            </h2>
          </div>
          <button
            type="button"
            className="routex-dialog-close"
            aria-label="Close edit modal"
            title="Close (Esc)"
            disabled={pending}
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <form onSubmit={handleSubmit}>
          <div className="routex-dialog-body finance-expense-dialog-body">
            {errorMessage ? (
              <div className="delivery-form-alert" role="alert">
                {errorMessage}
              </div>
            ) : null}

            {/* Type Switcher */}
            <div className="finance-type-toggle-group" style={{ marginBottom: "14px" }}>
              <button
                type="button"
                className={`finance-type-toggle-btn${transactionType === "Incoming" ? " active income" : ""}`}
                onClick={() => setTransactionType("Incoming")}
                disabled={pending}
              >
                + Company Revenue
              </button>
              <button
                type="button"
                className={`finance-type-toggle-btn${transactionType === "Outgoing" ? " active expense" : ""}`}
                onClick={() => setTransactionType("Outgoing")}
                disabled={pending}
              >
                - Company Expense
              </button>
            </div>

            <div className="routex-dialog-grid-2">
              <div className="routex-dialog-field">
                <label htmlFor="edit-expense-amount">
                  Amount (₱) <span className="required-asterisk" aria-hidden="true">*</span>
                </label>
                <div className="peso-input-wrap">
                  <span className="peso-prefix" aria-hidden="true">
                    ₱
                  </span>
                  <input
                    id="edit-expense-amount"
                    type="text"
                    inputMode="decimal"
                    className="peso-input"
                    placeholder="0.00"
                    value={amount}
                    onKeyDown={handlePositiveDecimalKeyDown}
                    onChange={(e) => setAmount(sanitizePositiveDecimalInput(e.target.value))}
                    disabled={pending}
                    required
                  />
                </div>
              </div>

              <div className="routex-dialog-field">
                <label htmlFor="edit-expense-date">
                  Date <span className="required-asterisk" aria-hidden="true">*</span>
                </label>
                <SingleDatePicker
                  id="edit-expense-date"
                  min="2024-01-01"
                  value={expenseDate}
                  onChange={(val) => setExpenseDate(val)}
                  ariaLabel="Select transaction date"
                />
              </div>
            </div>

            <div className="routex-dialog-field">
              <label htmlFor="edit-expense-description">
                Description <span className="field-required-tag">(Optional)</span>
              </label>
              <input
                id="edit-expense-description"
                type="text"
                placeholder="Total Company Expenses"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                disabled={pending}
              />
            </div>

            <div className="routex-dialog-field">
              <label htmlFor="edit-expense-notes">
                Note / Reference <span className="field-required-tag">(Optional)</span>
              </label>
              <input
                id="edit-expense-notes"
                type="text"
                placeholder="e.g. Utilities, office supplies, invoice #"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                disabled={isBusy}
              />
            </div>

            {isOutsideEditWindow ? (
              <div
                style={{
                  padding: "10px 12px",
                  borderRadius: "8px",
                  backgroundColor: "rgba(245, 158, 11, 0.1)",
                  border: "1px solid rgba(245, 158, 11, 0.35)",
                  fontSize: "12px",
                  color: "var(--color-text-secondary)",
                  display: "flex",
                  flexDirection: "column",
                  gap: "10px",
                }}
              >
                <div>
                  <strong style={{ color: "#b45309" }}>Outside 2-Working-Day Window:</strong>{" "}
                  This transaction precedes {financeWindowMin}. Submitting will send a Backdating Edit Request to System Admin for approval.
                </div>
                <div className="routex-dialog-field" style={{ marginBottom: 0 }}>
                  <label htmlFor="edit-expense-backdate-reason">
                    Reason for Edit <span className="required-asterisk" aria-hidden="true">*</span>
                  </label>
                  <input
                    id="edit-expense-backdate-reason"
                    type="text"
                    placeholder="Explain why this past transaction needs to be edited..."
                    value={editReason}
                    onChange={(e) => setEditReason(e.target.value)}
                    disabled={isBusy}
                    required
                  />
                </div>
              </div>
            ) : null}
          </div>

          <footer className="routex-dialog-footer">
            <button
              type="button"
              className="secondary-button"
              disabled={isBusy}
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="primary-action-button"
              disabled={isBusy}
            >
              {isBusy
                ? isOutsideEditWindow
                  ? "Sending…"
                  : "Saving…"
                : isOutsideEditWindow
                ? "Send Request"
                : "Save Changes"}
            </button>
          </footer>
        </form>
      </div>
    </div>,
    document.body,
  );
}
