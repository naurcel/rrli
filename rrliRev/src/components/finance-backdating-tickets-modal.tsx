"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";

import { SingleDatePicker } from "@/components/single-date-picker";
import type {
  FinanceBackdatingApprovalTicket,
  FinanceBackdatingTicketStatus,
} from "@/features/finance/finance-backdating-ticket-store";
import { formatPeso } from "@/lib/format";

export function FinanceBackdatingTicketsModal({
  isOpen,
  onClose,
  isAdmin,
  canSubmitRequest,
}: {
  isOpen: boolean;
  onClose: () => void;
  isAdmin: boolean;
  canSubmitRequest: boolean;
}) {
  const [tickets, setTickets] = useState<FinanceBackdatingApprovalTicket[]>([]);
  const [loading, setLoading] = useState(false);
  const [filterStatus, setFilterStatus] = useState<FinanceBackdatingTicketStatus | "all">("all");
  const [viewTab, setViewTab] = useState<"queue" | "request">("queue");

  const [expenseDate, setExpenseDate] = useState("");
  const [description, setDescription] = useState("");
  const [referenceNumber, setReferenceNumber] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [decisionNotesById, setDecisionNotesById] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!canSubmitRequest && viewTab === "request") {
      setViewTab("queue");
    }
  }, [canSubmitRequest, viewTab]);

  async function fetchTickets() {
    try {
      setLoading(true);
      const res = await fetch("/api/finance/backdating-tickets");
      const data = await res.json().catch(() => null);
      if (data?.ok && Array.isArray(data.tickets)) {
        setTickets(data.tickets);
      }
    } catch {
      toast.error("Failed to load finance backdating requests.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (isOpen) {
      fetchTickets();
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === "undefined") return null;

  const filteredTickets =
    filterStatus === "all" ? tickets : tickets.filter((t) => t.status === filterStatus);

  const pendingCount = tickets.filter((t) => t.status === "pending").length;
  const approvedCount = tickets.filter((t) => t.status === "approved").length;
  const rejectedCount = tickets.filter((t) => t.status === "rejected").length;

  async function handleSubmitTicket(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    if (!expenseDate || !description.trim() || reason.trim().length < 5) {
      setFormError(
        "Transaction date, description, and a documented reason (at least 5 characters) are required.",
      );
      return;
    }

    try {
      setSubmitting(true);
      const res = await fetch("/api/finance/backdating-tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          expenseDate,
          description: description.trim(),
          referenceNumber: referenceNumber.trim() || undefined,
          amount: amount.trim() ? Number(amount) : undefined,
          reason: reason.trim(),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setFormError(data?.message || "Failed to submit backdating request.");
        return;
      }

      toast.success("Finance Backdating Request Submitted", {
        description: `Ticket ${data.ticket.id} queued for Administrator approval.`,
      });
      setExpenseDate("");
      setDescription("");
      setReferenceNumber("");
      setAmount("");
      setReason("");
      setViewTab("queue");
      await fetchTickets();
    } catch {
      setFormError("Network error submitting request.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDecide(ticketId: string, decision: "approve" | "reject") {
    const notes = (decisionNotesById[ticketId] ?? "").trim();
    try {
      setDecidingId(ticketId);
      const res = await fetch("/api/finance/backdating-tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "decide",
          ticketId,
          decision,
          decisionNotes: notes || undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        toast.error(data?.message || "Failed to process ticket decision.");
        return;
      }

      toast.success(
        decision === "approve"
          ? `Ticket ${ticketId} Approved`
          : `Ticket ${ticketId} Rejected`,
        {
          description:
            decision === "approve"
              ? `Finance can now record/edit transactions for ${data.ticket.expenseDate}.`
              : "Request has been declined.",
        },
      );
      setDecisionNotesById((prev) => {
        const next = { ...prev };
        delete next[ticketId];
        return next;
      });
      await fetchTickets();
    } catch {
      toast.error("Error processing ticket decision.");
    } finally {
      setDecidingId(null);
    }
  }

  return createPortal(
    <div
      className="routex-dialog-layer"
      role="dialog"
      aria-modal="true"
      aria-labelledby="finance-backdating-modal-title"
      style={{ zIndex: 1100 }}
    >
      <div className="routex-dialog-backdrop" onClick={onClose} />
      <div
        className="routex-dialog"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(94vw, 760px)",
          maxWidth: "760px",
          maxHeight: "88vh",
          display: "flex",
          flexDirection: "column",
          borderRadius: "16px",
          overflow: "hidden",
        }}
      >
        <header className="routex-dialog-header">
          <div>
            <h2 id="finance-backdating-modal-title" style={{ fontSize: "18px", fontWeight: 750 }}>
              Finance Backdating Requests
            </h2>
            <p style={{ margin: "4px 0 0", fontSize: "12px", color: "var(--color-text-muted)" }}>
              Transactions dated beyond the rolling 1-working-day window require Administrator approval.
            </p>
          </div>
          <button
            type="button"
            className="routex-dialog-close"
            onClick={onClose}
            aria-label="Close dialog"
            title="Close (Esc)"
          >
            ×
          </button>
        </header>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            padding: "8px 24px",
            borderBottom: "1px solid var(--color-border)",
            backgroundColor: "var(--color-surface-subtle)",
            gap: "8px",
          }}
        >
          <div className="backdating-view-tabs" role="tablist" aria-label="Request views">
            <button
              type="button"
              role="tab"
              aria-selected={viewTab === "queue"}
              className={viewTab === "queue" ? "active" : ""}
              onClick={() => setViewTab("queue")}
            >
              <span>Requests Queue ({tickets.length})</span>
              {pendingCount > 0 && (
                <span className="routex-badge tone-warning" style={{ marginLeft: "6px" }}>
                  {pendingCount} Pending
                </span>
              )}
            </button>
            {canSubmitRequest ? (
              <button
                type="button"
                role="tab"
                aria-selected={viewTab === "request"}
                className={viewTab === "request" ? "active" : ""}
                onClick={() => setViewTab("request")}
              >
                + New Request
              </button>
            ) : null}
          </div>
        </div>

        <div style={{ overflowY: "auto", flex: 1, padding: "18px 24px 24px" }}>
          {viewTab === "queue" ? (
            <>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "10px",
                  marginBottom: "14px",
                  flexWrap: "wrap",
                }}
              >
                <span style={{ fontSize: "12px", fontWeight: 600, color: "var(--color-text-muted)" }}>
                  Filter:
                </span>
                <div className="backdating-filter-pills" role="tablist" aria-label="Filter requests by status">
                  {(["all", "pending", "approved", "rejected"] as const).map((status) => {
                    const count =
                      status === "all"
                        ? tickets.length
                        : status === "pending"
                          ? pendingCount
                          : status === "approved"
                            ? approvedCount
                            : rejectedCount;
                    const label = status.charAt(0).toUpperCase() + status.slice(1);
                    return (
                      <button
                        key={status}
                        type="button"
                        role="tab"
                        aria-selected={filterStatus === status}
                        className={filterStatus === status ? "active" : ""}
                        onClick={() => setFilterStatus(status)}
                      >
                        {label} ({count})
                      </button>
                    );
                  })}
                </div>
              </div>

              {loading ? (
                <div style={{ padding: "40px", textAlign: "center" }} className="meta-text">
                  Loading backdating requests...
                </div>
              ) : filteredTickets.length === 0 ? (
                <div
                  style={{
                    padding: "40px 20px",
                    textAlign: "center",
                    background: "var(--surface-muted, #f8fafc)",
                    borderRadius: "10px",
                    border: "1px dashed var(--border-subtle, #cbd5e1)",
                  }}
                >
                  <strong style={{ display: "block", marginBottom: "4px" }}>
                    No requests found
                  </strong>
                  <span className="meta-text">
                    Finance backdating requests submitted for historical transaction dates will appear here.
                  </span>
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                  {filteredTickets.map((t) => {
                    const isPending = t.status === "pending";
                    const isApproved = t.status === "approved";

                    return (
                      <div
                        key={t.id}
                        style={{
                          padding: "14px 16px",
                          borderRadius: "10px",
                          border: `1px solid ${
                            isPending
                              ? "rgba(245, 158, 11, 0.35)"
                              : isApproved
                                ? "rgba(16, 185, 129, 0.3)"
                                : "rgba(239, 68, 68, 0.25)"
                          }`,
                          background: "var(--surface-card, #ffffff)",
                          display: "flex",
                          flexDirection: "column",
                          gap: "10px",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "flex-start",
                            gap: "12px",
                            flexWrap: "wrap",
                          }}
                        >
                          <div>
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: "8px",
                                flexWrap: "wrap",
                              }}
                            >
                              <span
                                style={{
                                  fontWeight: 700,
                                  fontSize: "0.95rem",
                                  color: "var(--ink-primary)",
                                }}
                              >
                                {t.description}
                              </span>
                              <span
                                className={`badge ${
                                  isPending ? "warning" : isApproved ? "success" : "danger"
                                }`}
                                style={{ textTransform: "uppercase", fontSize: "0.7rem" }}
                              >
                                {t.status}
                              </span>
                              <span className="meta-text" style={{ fontSize: "0.78rem" }}>
                                {t.id}
                              </span>
                            </div>
                            <div className="meta-text" style={{ marginTop: "3px", fontSize: "0.82rem" }}>
                              Transaction Date: <strong>{t.expenseDate}</strong>
                              {t.amount != null ? ` · ${formatPeso(t.amount)}` : ""}
                              {t.referenceNumber ? ` · Ref: ${t.referenceNumber}` : ""}
                            </div>
                          </div>

                          <div
                            className="meta-text"
                            style={{ textAlign: "right", fontSize: "0.78rem" }}
                          >
                            <div>
                              Requested by <strong>@{t.requestedBy.username}</strong>
                            </div>
                            <div>{new Date(t.createdAt).toLocaleDateString()}</div>
                          </div>
                        </div>

                        <div
                          style={{
                            padding: "10px 12px",
                            borderRadius: "8px",
                            background: "var(--surface-muted, #f8fafc)",
                            fontSize: "0.85rem",
                            lineHeight: 1.45,
                            color: "var(--ink-secondary, #334155)",
                          }}
                        >
                          <strong>Reason:</strong> {t.reason}
                        </div>

                        {t.status !== "pending" && t.decidedBy && (
                          <div
                            className="meta-text"
                            style={{
                              fontSize: "0.78rem",
                              display: "flex",
                              justifyContent: "space-between",
                              borderTop: "1px solid var(--border-subtle, #f1f5f9)",
                              paddingTop: "8px",
                            }}
                          >
                            <span>
                              {isApproved ? "✓ Approved" : "✕ Rejected"} by{" "}
                              <strong>@{t.decidedBy.username}</strong>
                              {t.decisionNotes ? ` — "${t.decisionNotes}"` : ""}
                            </span>
                            {t.decidedAt && (
                              <span>{new Date(t.decidedAt).toLocaleDateString()}</span>
                            )}
                          </div>
                        )}

                        {isPending && isAdmin && (
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: "10px",
                              borderTop: "1px solid var(--border-subtle, #f1f5f9)",
                              paddingTop: "10px",
                              flexWrap: "wrap",
                            }}
                          >
                            <input
                              type="text"
                              placeholder="Review notes (optional)..."
                              value={decisionNotesById[t.id] ?? ""}
                              onChange={(e) =>
                                setDecisionNotesById((prev) => ({
                                  ...prev,
                                  [t.id]: e.target.value,
                                }))
                              }
                              className="settings-input"
                              style={{ flex: 1, minWidth: "180px", fontSize: "12px" }}
                            />
                            <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                              <button
                                type="button"
                                className="secondary-button"
                                style={{
                                  minHeight: "32px",
                                  padding: "0 12px",
                                  fontSize: "12px",
                                  color: "#dc2626",
                                  borderColor: "rgba(220, 38, 38, 0.25)",
                                }}
                                disabled={decidingId === t.id}
                                onClick={() => handleDecide(t.id, "reject")}
                              >
                                Reject
                              </button>
                              <button
                                type="button"
                                className="primary-action-button"
                                style={{ minHeight: "32px", padding: "0 14px", fontSize: "12px" }}
                                disabled={decidingId === t.id}
                                onClick={() => handleDecide(t.id, "approve")}
                              >
                                {decidingId === t.id ? "Saving…" : "Approve"}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            <form
              onSubmit={handleSubmitTicket}
              style={{ display: "flex", flexDirection: "column", gap: "14px" }}
            >
              {formError && (
                <div className="notice" role="alert">
                  <strong>Validation Error:</strong> {formError}
                </div>
              )}

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                <div className="field-group">
                  <label htmlFor="fin-ticket-date">Transaction Date *</label>
                  <SingleDatePicker
                    id="fin-ticket-date"
                    value={expenseDate}
                    onChange={setExpenseDate}
                    placeholder="Select transaction date"
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="fin-ticket-desc">Description *</label>
                  <input
                    id="fin-ticket-desc"
                    type="text"
                    required
                    placeholder="e.g. Office Supplies"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                <div className="field-group">
                  <label htmlFor="fin-ticket-amount">Amount (Optional)</label>
                  <input
                    id="fin-ticket-amount"
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="0.00"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="fin-ticket-ref">Reference / Voucher No. (Optional)</label>
                  <input
                    id="fin-ticket-ref"
                    type="text"
                    placeholder="e.g. OR-2026-114"
                    value={referenceNumber}
                    onChange={(e) => setReferenceNumber(e.target.value)}
                  />
                </div>
              </div>

              <div className="field-group">
                <label htmlFor="fin-ticket-reason">Documented Justification Reason *</label>
                <textarea
                  id="fin-ticket-reason"
                  rows={3}
                  required
                  placeholder="Explain why this transaction was not recorded/edited within the 1-working-day window..."
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  style={{ resize: "vertical" }}
                />
              </div>

              <div
                style={{
                  display: "flex",
                  justifyContent: "flex-end",
                  gap: "8px",
                  marginTop: "6px",
                }}
              >
                <button
                  type="button"
                  className="secondary-button"
                  style={{ minHeight: "32px", padding: "0 14px", fontSize: "12px" }}
                  onClick={() => setViewTab("queue")}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="primary-action-button"
                  style={{ minHeight: "32px", padding: "0 14px", fontSize: "12px" }}
                  disabled={submitting}
                >
                  {submitting ? "Submitting…" : "Submit"}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
