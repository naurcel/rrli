"use client";

import { useEffect, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";

import { SingleDatePicker } from "@/components/single-date-picker";
import type { BackdatingApprovalTicket, BackdatingTicketStatus } from "@/features/deliveries/delivery-backdating-ticket-store";
import type { DeliveryLedgerItem } from "@/features/deliveries/server/delivery-repository";

export function BackdatingTicketsModal({
  isOpen,
  onClose,
  currentUserRole,
  currentUsername: _currentUsername,
  initialWaybill,
  initialDeliveryDate,
  canSubmitRequest,
  onTicketApproved,
}: {
  isOpen: boolean;
  onClose: () => void;
  currentUserRole: string;
  currentUsername?: string;
  initialWaybill?: string;
  initialDeliveryDate?: string;
  canSubmitRequest?: boolean;
  onTicketApproved?: (ticket: BackdatingApprovalTicket) => void;
}) {
  const [tickets, setTickets] = useState<BackdatingApprovalTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterStatus, setFilterStatus] = useState<"all" | BackdatingTicketStatus>("all");
  const [viewTab, setViewTab] = useState<"queue" | "request">("queue");

  // New request form state
  const [recordSearch, setRecordSearch] = useState("");
  const [searchableDeliveries, setSearchableDeliveries] = useState<DeliveryLedgerItem[]>([]);
  const [selectedDelivery, setSelectedDelivery] = useState<DeliveryLedgerItem | null>(null);
  const [waybillNumber, setWaybillNumber] = useState(initialWaybill || "");
  const [deliveryDate, setDeliveryDate] = useState(initialDeliveryDate || "");
  const [clientName, setClientName] = useState("");
  const [plateNumber, setPlateNumber] = useState("");
  const [reason, setReason] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  // Decision state for Admin
  const [decisionNotesById, setDecisionNotesById] = useState<Record<string, string>>({});
  const [isPending, startTransition] = useTransition();

  const isAdmin = currentUserRole === "admin" || currentUserRole === "superadmin";
  const canSubmit = (canSubmitRequest ?? true) && !isAdmin;

  useEffect(() => {
    if (!canSubmit && viewTab === "request") {
      setViewTab("queue");
    }
  }, [canSubmit, viewTab]);

  useEffect(() => {
    if (!isOpen || !canSubmit) return;
    let cancelled = false;
    fetch("/api/deliveries?page=1&pageSize=200")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const list = data?.items ?? data?.deliveries;
        if (!cancelled && Array.isArray(list)) {
          setSearchableDeliveries(list);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isOpen, canSubmit]);

  useEffect(() => {
    if (initialWaybill) setWaybillNumber(initialWaybill);
    if (initialDeliveryDate) setDeliveryDate(initialDeliveryDate);
  }, [initialWaybill, initialDeliveryDate]);

  async function fetchTickets() {
    try {
      setLoading(true);
      const res = await fetch("/api/deliveries/backdating-tickets");
      const data = await res.json().catch(() => null);
      if (data?.ok && Array.isArray(data.tickets)) {
        setTickets(data.tickets);
      }
    } catch {
      toast.error("Failed to load backdating requests.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (isOpen) {
      fetchTickets();
      if (initialWaybill && !isAdmin) {
        setViewTab("request");
      }
    }
  }, [isOpen, initialWaybill, isAdmin]);

  // Escape key handler & scroll lock
  useEffect(() => {
    if (!isOpen) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !isPending) {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = originalOverflow;
    };
  }, [isOpen, isPending, onClose]);

  if (!isOpen) return null;

  async function handleCreateTicket(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    if (!waybillNumber.trim()) {
      setFormError("Waybill number is required.");
      return;
    }
    if (!deliveryDate) {
      setFormError("Delivery date is required.");
      return;
    }
    if (reason.trim().length < 5) {
      setFormError("A business reason of at least 5 characters is required.");
      return;
    }

    const proposedChanges: Array<{ field: string; label: string; from: string; to: string }> = [];
    if (selectedDelivery) {
      const origDate = selectedDelivery.deliveryDate?.slice(0, 10) || "";
      if (origDate && deliveryDate !== origDate) {
        proposedChanges.push({ field: "deliveryDate", label: "Delivery Date", from: origDate, to: deliveryDate });
      }
      if (clientName.trim() && clientName.trim() !== (selectedDelivery.clientName || "")) {
        proposedChanges.push({ field: "clientName", label: "Client", from: selectedDelivery.clientName || "—", to: clientName.trim() });
      }
      if (plateNumber.trim() && plateNumber.trim().toUpperCase() !== (selectedDelivery.plateNumber || "").toUpperCase()) {
        proposedChanges.push({ field: "plateNumber", label: "Truck Plate", from: selectedDelivery.plateNumber || "—", to: plateNumber.trim().toUpperCase() });
      }
    }

    startTransition(async () => {
      try {
        const res = await fetch("/api/deliveries/backdating-tickets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "create",
            deliveryId: selectedDelivery?.id,
            waybillNumber: waybillNumber.trim().toUpperCase(),
            deliveryDate,
            clientName: clientName.trim() || undefined,
            plateNumber: plateNumber.trim() || undefined,
            proposedChanges: proposedChanges.length > 0 ? proposedChanges : undefined,
            reason: reason.trim(),
          }),
        });

        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok) {
          setFormError(data?.message || "Failed to submit backdating request.");
          return;
        }

        toast.success(`Request for Waybill #${waybillNumber.trim().toUpperCase()} submitted for Admin review.`);
        setSelectedDelivery(null);
        setRecordSearch("");
        setReason("");
        setViewTab("queue");
        fetchTickets();
      } catch {
        setFormError("A network error occurred while submitting the request.");
      }
    });
  }

  async function handleDecideTicket(ticketId: string, decision: "approve" | "reject") {
    const notes = (decisionNotesById[ticketId] ?? "").trim();
    startTransition(async () => {
      try {
        const res = await fetch("/api/deliveries/backdating-tickets", {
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
          toast.error(data?.message || `Failed to ${decision} request.`);
          return;
        }

        toast.success(`Request ${ticketId} has been ${decision === "approve" ? "approved" : "rejected"}.`);
        setDecisionNotesById((prev) => {
          const next = { ...prev };
          delete next[ticketId];
          return next;
        });
        fetchTickets();

        if (decision === "approve" && onTicketApproved) {
          onTicketApproved(data.ticket);
        }
      } catch {
        toast.error("Network error processing decision.");
      }
    });
  }

  const filteredTickets = tickets.filter((t) => {
    if (filterStatus === "all") return true;
    return t.status === filterStatus;
  });

  const counts = {
    all: tickets.length,
    pending: tickets.filter((t) => t.status === "pending").length,
    approved: tickets.filter((t) => t.status === "approved").length,
    rejected: tickets.filter((t) => t.status === "rejected").length,
  };

  return createPortal(
    <div
      className="routex-dialog-layer"
      role="dialog"
      aria-modal="true"
      aria-labelledby="backdating-modal-title"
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
        {/* Header */}
        <header className="routex-dialog-header">
          <div>
            <h2 id="backdating-modal-title" style={{ fontSize: "18px", fontWeight: 750 }}>
              Backdating Requests
            </h2>
            <p style={{ margin: "4px 0 0", fontSize: "12px", color: "var(--color-text-muted)" }}>
              Deliveries dated beyond the rolling 3-working-day window require Administrator approval.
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

        {/* Tab switcher */}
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
          <div
            className="backdating-view-tabs"
            role="tablist"
            aria-label="Request views"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewTab === "queue"}
              onClick={() => setViewTab("queue")}
              className={`backdating-tab-btn ${viewTab === "queue" ? "active" : ""}`}
            >
              <span>Requests Queue ({counts.all})</span>
              {counts.pending > 0 ? (
                <span
                  style={{
                    display: "inline-block",
                    padding: "1px 6px",
                    borderRadius: "10px",
                    fontSize: "10px",
                    fontWeight: 700,
                    backgroundColor: "#fffbeb",
                    color: "#92400e",
                    border: "1px solid #fef3c7",
                  }}
                >
                  {counts.pending} Pending
                </span>
              ) : null}
            </button>
            {canSubmit && (
              <button
                type="button"
                role="tab"
                aria-selected={viewTab === "request"}
                onClick={() => setViewTab("request")}
                className={`backdating-tab-btn ${viewTab === "request" ? "active" : ""}`}
              >
                + New Request
              </button>
            )}
          </div>
        </div>

        {/* Modal Body */}
        <div className="routex-dialog-body" style={{ padding: "20px 24px", overflowY: "auto", flex: 1 }}>
          {viewTab === "queue" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
              {/* Filter pills */}
              <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                <span style={{ fontSize: "11.5px", color: "var(--color-text-muted)", fontWeight: 600, marginRight: "4px" }}>
                  Filter:
                </span>
                <div className="backdating-filter-tabs" role="tablist" aria-label="Filter requests by status">
                  {(
                    [
                      { id: "all", label: `All (${counts.all})` },
                      { id: "pending", label: `Pending (${counts.pending})` },
                      { id: "approved", label: `Approved (${counts.approved})` },
                      { id: "rejected", label: `Rejected (${counts.rejected})` },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={filterStatus === tab.id}
                      className={filterStatus === tab.id ? "active" : ""}
                      onClick={() => setFilterStatus(tab.id)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {loading ? (
                <div style={{ textAlign: "center", padding: "48px 24px", color: "var(--color-text-muted)", fontSize: "13px" }}>
                  Loading requests…
                </div>
              ) : filteredTickets.length === 0 ? (
                <div
                  style={{
                    textAlign: "center",
                    padding: "44px 24px",
                    color: "var(--color-text-muted)",
                    border: "1px dashed var(--color-border)",
                    borderRadius: "10px",
                    backgroundColor: "var(--color-surface-subtle)",
                  }}
                >
                  <p style={{ margin: 0, fontWeight: 650, fontSize: "13.5px", color: "var(--color-text-primary)" }}>
                    No requests found
                  </p>
                  <p style={{ margin: "4px 0 0", fontSize: "12px" }}>
                    Backdating requests submitted for historical delivery dates will appear here.
                  </p>
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                  {filteredTickets.map((t) => (
                    <div
                      key={t.id}
                      style={{
                        padding: "16px 18px",
                        borderRadius: "10px",
                        border: "1px solid var(--color-border)",
                        backgroundColor: "var(--color-surface)",
                        display: "flex",
                        flexDirection: "column",
                        gap: "10px",
                        boxShadow: "0 1px 3px rgba(0, 0, 0, 0.02)",
                        transition: "border-color 0.15s ease",
                      }}
                    >
                      {/* Top Header Row */}
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px" }}>
                        <div>
                          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                            <strong style={{ fontSize: "14px", fontWeight: 700, color: "var(--color-text-primary)", fontFamily: "var(--font-mono, monospace)" }}>
                              Waybill #{t.waybillNumber}
                            </strong>
                            <span
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "4px",
                                fontSize: "11.5px",
                                fontWeight: 600,
                                padding: "2px 7px",
                                borderRadius: "5px",
                                background: "var(--color-surface-subtle)",
                                color: "var(--color-text-secondary)",
                                border: "1px solid var(--color-border)",
                              }}
                            >
                              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <rect width="18" height="18" x="3" y="4" rx="2" ry="2" />
                                <line x1="16" x2="16" y1="2" y2="6" />
                                <line x1="8" x2="8" y1="2" y2="6" />
                                <line x1="3" x2="21" y1="10" y2="10" />
                              </svg>
                              {t.deliveryDate}
                            </span>
                          </div>
                          <div style={{ fontSize: "11px", color: "var(--color-text-muted)", marginTop: "3px" }}>
                            Requested by {t.requestedBy.fullName} (@{t.requestedBy.username}) · {new Date(t.createdAt).toLocaleDateString()}
                          </div>
                        </div>

                        {/* Status badge */}
                        <span
                          className={`routex-badge ${
                            t.status === "approved"
                              ? "tone-success"
                              : t.status === "rejected"
                                ? "tone-danger"
                                : "tone-warning"
                          }`}
                          style={{ flexShrink: 0 }}
                        >
                          {t.status === "approved" ? "Approved" : t.status === "rejected" ? "Rejected" : "Pending"}
                        </span>
                      </div>

                      {/* Client / Plate metadata */}
                      {(t.clientName || t.plateNumber) && (
                        <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", fontSize: "11.5px", color: "var(--color-text-secondary)" }}>
                          {t.clientName ? <span><strong>Client:</strong> {t.clientName}</span> : null}
                          {t.clientName && t.plateNumber ? <span aria-hidden="true">·</span> : null}
                          {t.plateNumber ? <span><strong>Plate:</strong> {t.plateNumber}</span> : null}
                        </div>
                      )}

                      {t.proposedChanges && t.proposedChanges.length > 0 ? (
                        <div
                          style={{
                            padding: "8px 12px",
                            borderRadius: "6px",
                            backgroundColor: "rgba(245, 158, 11, 0.08)",
                            border: "1px solid rgba(245, 158, 11, 0.25)",
                            fontSize: "12px",
                            display: "flex",
                            flexDirection: "column",
                            gap: "4px",
                          }}
                        >
                          <strong style={{ color: "#b45309" }}>Proposed Changes:</strong>
                          {t.proposedChanges.map((chg, idx) => (
                            <div key={`${chg.field}-${idx}`} style={{ color: "var(--color-text-secondary)" }}>
                              <span style={{ fontWeight: 600 }}>{chg.label}:</span>{" "}
                              <span style={{ textDecoration: "line-through", opacity: 0.7 }}>{chg.from}</span>{" "}
                              → <strong>{chg.to}</strong>
                            </div>
                          ))}
                        </div>
                      ) : null}

                      {/* Reason callout */}
                      <div
                        style={{
                          fontSize: "12.5px",
                          lineHeight: 1.45,
                          color: "var(--color-text-primary)",
                          padding: "8px 12px",
                          borderRadius: "6px",
                          backgroundColor: "var(--color-surface-subtle)",
                          borderLeft: "3px solid var(--color-accent)",
                          wordBreak: "break-word",
                        }}
                      >
                        <span style={{ fontWeight: 600, color: "var(--color-text-secondary)", marginRight: "4px" }}>
                          Reason:
                        </span>
                        {t.reason}
                      </div>

                      {/* Admin Decision note */}
                      {t.status !== "pending" && t.decidedBy && (
                        <div
                          style={{
                            padding: "8px 12px",
                            borderRadius: "6px",
                            backgroundColor: "var(--color-surface-subtle)",
                            fontSize: "12px",
                            border: "1px solid var(--color-border)",
                          }}
                        >
                          <div style={{ fontWeight: 600, color: "var(--color-text-primary)", fontSize: "11.5px" }}>
                            Decision by {t.decidedBy.fullName} (@{t.decidedBy.username}):
                          </div>
                          {t.decisionNotes ? (
                            <p style={{ margin: "3px 0 0", color: "var(--color-text-secondary)", fontSize: "12px", fontStyle: "italic" }}>
                              {t.decisionNotes}
                            </p>
                          ) : (
                            <span style={{ fontStyle: "italic", color: "var(--color-text-muted)", fontSize: "11.5px" }}>
                              No review note provided.
                            </span>
                          )}
                        </div>
                      )}

                      {/* Admin Decision Actions */}
                      {isAdmin && t.status === "pending" && (
                        <div
                          style={{
                            marginTop: "4px",
                            borderTop: "1px solid var(--color-border)",
                            paddingTop: "10px",
                            display: "flex",
                            alignItems: "center",
                            gap: "8px",
                            flexWrap: "wrap",
                          }}
                        >
                          <input
                            id={`backdating-decision-notes-${t.id}`}
                            type="text"
                            value={decisionNotesById[t.id] ?? ""}
                            onChange={(e) =>
                              setDecisionNotesById((prev) => ({
                                ...prev,
                                [t.id]: e.target.value,
                              }))
                            }
                            placeholder="Review notes (optional)..."
                            aria-label={`Review notes for waybill ${t.waybillNumber}`}
                            className="settings-input"
                            style={{ flex: 1, minWidth: "180px", fontSize: "12px" }}
                          />
                          <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                            <button
                              type="button"
                              disabled={isPending}
                              onClick={() => handleDecideTicket(t.id, "reject")}
                              className="secondary-button"
                              style={{
                                minHeight: "32px",
                                padding: "0 12px",
                                fontSize: "12px",
                                color: "#dc2626",
                                borderColor: "rgba(220, 38, 38, 0.25)",
                              }}
                            >
                              Reject
                            </button>
                            <button
                              type="button"
                              disabled={isPending}
                              onClick={() => handleDecideTicket(t.id, "approve")}
                              className="primary-action-button"
                              style={{ minHeight: "32px", padding: "0 14px", fontSize: "12px" }}
                            >
                              {isPending ? "Saving…" : "Approve"}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {viewTab === "request" && (
            <form onSubmit={handleCreateTicket} style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
              <div
                style={{
                  padding: "10px 14px",
                  borderRadius: "8px",
                  backgroundColor: "var(--color-surface-subtle)",
                  border: "1px solid var(--color-border)",
                  fontSize: "12px",
                  color: "var(--color-text-secondary)",
                  lineHeight: 1.45,
                }}
              >
                <strong>Backdating Policy:</strong> Recording deliveries older than the rolling 3-working-day window requires an Administrator review and approved justification.
              </div>

              {formError && (
                <div
                  style={{
                    padding: "9px 13px",
                    borderRadius: "6px",
                    backgroundColor: "rgba(239, 68, 68, 0.08)",
                    color: "#dc2626",
                    fontSize: "12px",
                    border: "1px solid rgba(239, 68, 68, 0.25)",
                    fontWeight: 500,
                  }}
                  role="alert"
                >
                  {formError}
                </div>
              )}

              <div className="routex-dialog-field">
                <label htmlFor="del-ticket-search">
                  Search Existing Delivery <span className="field-required-tag">(Optional — auto-fills fields for edit request)</span>
                </label>
                <input
                  id="del-ticket-search"
                  type="search"
                  placeholder="Search by waybill #, client, plate, or date…"
                  value={recordSearch}
                  onChange={(e) => setRecordSearch(e.target.value)}
                />
                {recordSearch.trim() && !selectedDelivery ? (
                  <div
                    style={{
                      marginTop: "6px",
                      maxHeight: "150px",
                      overflowY: "auto",
                      border: "1px solid var(--color-border)",
                      borderRadius: "8px",
                      background: "var(--color-surface)",
                    }}
                  >
                    {searchableDeliveries
                      .filter((del) => {
                        const q = recordSearch.trim().toLowerCase();
                        return (
                          (del.waybillNumber || "").toLowerCase().includes(q) ||
                          (del.clientName || "").toLowerCase().includes(q) ||
                          (del.plateNumber || "").toLowerCase().includes(q) ||
                          (del.deliveryDate || "").includes(q)
                        );
                      })
                      .slice(0, 8)
                      .map((del) => (
                        <button
                          key={del.id}
                          type="button"
                          onClick={() => {
                            setSelectedDelivery(del);
                            setWaybillNumber(del.waybillNumber || "");
                            setDeliveryDate((del.deliveryDate || "").slice(0, 10));
                            setClientName(del.clientName || "");
                            setPlateNumber(del.plateNumber || "");
                            setRecordSearch(`#${del.waybillNumber} · ${del.clientName}`);
                          }}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            width: "100%",
                            padding: "8px 12px",
                            textAlign: "left",
                            border: 0,
                            borderBottom: "1px solid var(--color-border)",
                            background: "transparent",
                            fontSize: "12px",
                            cursor: "pointer",
                          }}
                        >
                          <span>
                            <strong>#{del.waybillNumber}</strong> · {del.clientName}
                          </span>
                          <span>{del.plateNumber} · {(del.deliveryDate || "").slice(0, 10)}</span>
                        </button>
                      ))}
                  </div>
                ) : null}
                {selectedDelivery ? (
                  <div style={{ marginTop: "6px", display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "12px", color: "#b45309" }}>
                    <span>Selected Waybill <strong>#{selectedDelivery.waybillNumber}</strong></span>
                    <button
                      type="button"
                      className="secondary-button"
                      style={{ minHeight: "26px", padding: "0 8px", fontSize: "11px" }}
                      onClick={() => {
                        setSelectedDelivery(null);
                        setRecordSearch("");
                      }}
                    >
                      Clear selection
                    </button>
                  </div>
                ) : null}
              </div>

              <div className="routex-dialog-grid-2">
                <div className="routex-dialog-field">
                  <label htmlFor="backdating-waybill-input">
                    Waybill Number <span className="required-asterisk" aria-hidden="true">*</span>
                  </label>
                  <input
                    id="backdating-waybill-input"
                    type="text"
                    required
                    value={waybillNumber}
                    onChange={(e) => setWaybillNumber(e.target.value.toUpperCase())}
                    placeholder="e.g. WB-2026-9041"
                  />
                </div>

                <div className="routex-dialog-field">
                  <label htmlFor="backdating-delivery-date">
                    Delivery Date <span className="required-asterisk" aria-hidden="true">*</span>
                  </label>
                  <SingleDatePicker
                    id="backdating-delivery-date"
                    min="2024-01-01"
                    value={deliveryDate}
                    onChange={(val) => setDeliveryDate(val)}
                    ariaLabel="Select backdated delivery date"
                  />
                </div>
              </div>

              <div className="routex-dialog-grid-2">
                <div className="routex-dialog-field">
                  <label htmlFor="backdating-client-input">
                    Client Name <span className="field-required-tag">(Optional)</span>
                  </label>
                  <input
                    id="backdating-client-input"
                    type="text"
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    placeholder="e.g. Jollibee Foods Corp."
                  />
                </div>

                <div className="routex-dialog-field">
                  <label htmlFor="backdating-plate-input">
                    Truck Plate <span className="field-required-tag">(Optional)</span>
                  </label>
                  <input
                    id="backdating-plate-input"
                    type="text"
                    value={plateNumber}
                    onChange={(e) => setPlateNumber(e.target.value)}
                    placeholder="e.g. NBD-1234"
                  />
                </div>
              </div>

              <div className="routex-dialog-field">
                <label htmlFor="backdating-reason-input">
                  Business Justification / Reason <span className="required-asterisk" aria-hidden="true">*</span>
                </label>
                <textarea
                  id="backdating-reason-input"
                  required
                  rows={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Explain why this delivery is being recorded/edited beyond the rolling 3-working-day window..."
                  style={{ resize: "vertical" }}
                />
              </div>

              <footer className="routex-dialog-footer" style={{ padding: "12px 0 0", borderTop: "1px solid var(--color-border)" }}>
                <button
                  type="button"
                  onClick={() => setViewTab("queue")}
                  className="secondary-button"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="primary-action-button"
                >
                  {isPending ? "Sending…" : "Send Request"}
                </button>
              </footer>
            </form>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
