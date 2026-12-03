"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { useAuthenticatedActor } from "@/components/auth-context";
import {
  beginDateRangeLoad,
  endDateRangeLoad,
  GlobalDateRangePicker,
  isDateInRange,
  parseDateValue,
  useGlobalDateRange,
} from "@/components/global-date-range-picker";
import { OperationalTopbar } from "@/components/operational-topbar";
import { RoundedSelect } from "@/components/rounded-select";
import { TablePagination } from "@/components/table-pagination";
import { ImageViewerModal } from "@/components/image-viewer-modal";
import { useSearchBuffer } from "@/components/search-buffer";
import type { DeliveryLedgerItem } from "@/features/deliveries/server/delivery-repository";
import { isImageDocument, triggerDocumentDownload } from "@/features/deliveries/pod-utils";
import { derivePodVerificationStatus, getLocationLabel } from "@/features/deliveries/delivery-domain";
import {
  selectBrowserPreviewDeliveries,
  upsertBrowserPreviewDelivery,
} from "@/features/deliveries/browser-preview-deliveries";
import {
  readArchiveMachineSnapshot,
  ROUTEX_ARCHIVE_MACHINE_CHANGED,
} from "@/features/archive/archive-machine";
import { canManageDocuments } from "@/lib/auth/rbac";
import { withReturnContext } from "@/lib/navigation/return-context";

function toDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export default function PodDocumentsPage() {
  const actor = useAuthenticatedActor();
  const { range, setRange } = useGlobalDateRange();
  const canManage = canManageDocuments(actor.role);

  const [deliveries, setDeliveries] = useState<readonly DeliveryLedgerItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filterStatus, setFilterStatus] = useState("All Drop-offs");
  const {
    value: searchQuery,
    setValue: setSearchQuery,
    bufferedQuery,
    isBuffering: isSearchBuffering,
    clear: clearSearch,
    reset: resetSearch,
  } = useSearchBuffer();
  const [feedback, setFeedback] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);

  // Modal inspection state
  const [inspectingStop, setInspectingStop] = useState<{
    tripId: string;
    waybillNumber: string;
    deliveryDate: string;
    clientName: string;
    plateNumber: string;
    version: number;
    stop: DeliveryLedgerItem["dropoffs"][number];
    hasPod: boolean;
  } | null>(null);

  const [docDetail, setDocDetail] = useState<{
    id?: string;
    filename?: string;
    status?: string;
    downloadUrl?: string | null;
    isMock?: boolean;
    storageError?: string | null;
  } | null>(null);
  const [docLoading, setDocLoading] = useState(false);
  const [docActionError, setDocActionError] = useState<string | null>(null);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [docSubmitting, setDocSubmitting] = useState(false);
  const [fullscreenImage, setFullscreenImage] = useState<{
    url: string;
    title: string;
    subtitle?: string;
    filename?: string;
    deliveryId?: string;
    dropoffId?: string;
    notes?: string;
  } | null>(null);

  useEffect(() => {
    if (!inspectingStop) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !docSubmitting) {
        setInspectingStop(null);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [inspectingStop, docSubmitting]);

  useEffect(() => {
    if (!inspectingStop) return;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, [inspectingStop]);

  useEffect(() => {
    const controller = new AbortController();
    const loadId = `pod-documents:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    const loadPodDeliveries = () => {
      setLoading(true);
      setLoadError(null);

      const archive = readArchiveMachineSnapshot();
      if (archive) {
        setDeliveries(
          selectBrowserPreviewDeliveries({
            dateFrom: range.startDate ? toDateKey(range.startDate) : undefined,
            dateTo: range.endDate ? toDateKey(range.endDate) : undefined,
          }),
        );
        setLoading(false);
        return;
      }

      const params = new URLSearchParams({ page: "1", pageSize: "1000" });
      if (range.startDate) params.set("dateFrom", toDateKey(range.startDate));
      if (range.endDate) params.set("dateTo", toDateKey(range.endDate));

      beginDateRangeLoad(loadId);
      fetch(`/api/deliveries?${params.toString()}`, { signal: controller.signal })
        .then(async (response) => {
          const data = (await response.json()) as {
            ok?: boolean;
            items?: DeliveryLedgerItem[];
            message?: string;
          };
          if (!response.ok || !data.ok) {
            throw new Error(data.message ?? "Unable to load POD records.");
          }
          const remote = data.items ?? [];
          const local = selectBrowserPreviewDeliveries({
            dateFrom: range.startDate ? toDateKey(range.startDate) : undefined,
            dateTo: range.endDate ? toDateKey(range.endDate) : undefined,
          });
          const remoteIds = new Set(remote.map((item) => item.id));
          const remoteWaybills = new Set(
            remote.map((item) => item.waybillNumber.trim().toUpperCase()),
          );
          setDeliveries([
            ...remote,
            ...local.filter(
              (item) =>
                !remoteIds.has(item.id) &&
                !remoteWaybills.has(item.waybillNumber.trim().toUpperCase()),
            ),
          ]);
        })
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === "AbortError") return;
          setLoadError(error instanceof Error ? error.message : "Unable to load POD records.");
        })
        .finally(() => {
          endDateRangeLoad(loadId);
          setLoading(false);
        });
    };

    loadPodDeliveries();
    window.addEventListener(ROUTEX_ARCHIVE_MACHINE_CHANGED, loadPodDeliveries);
    return () => {
      endDateRangeLoad(loadId);
      window.removeEventListener(ROUTEX_ARCHIVE_MACHINE_CHANGED, loadPodDeliveries);
      controller.abort();
    };
  }, [range]);

  const dateFilteredDeliveries = useMemo(
    () => deliveries.filter((trip) => isDateInRange(trip.deliveryDate, range)),
    [deliveries, range],
  );

  const flattenedStops = useMemo(() => {
    return dateFilteredDeliveries.flatMap((trip) =>
      trip.dropoffs.map((stop) => ({
        tripId: trip.id,
        waybillNumber: trip.waybillNumber,
        deliveryDate: trip.deliveryDate,
        clientName: trip.clientName,
        plateNumber: trip.plateNumber,
        driverName: trip.driverName,
        version: trip.version,
        stop,
        hasPod: Boolean(stop.podSubmitted && stop.documentRef && stop.documentRef !== "Pending upload"),
      })),
    );
  }, [dateFilteredDeliveries]);

  const filteredStops = useMemo(() => {
    let list = flattenedStops;
    if (filterStatus === "POD Attached") {
      list = list.filter((item) => item.hasPod);
    } else if (filterStatus === "Pending POD" || filterStatus === "Missing POD") {
      list = list.filter((item) => !item.hasPod);
    }
    const q = bufferedQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter((item) =>
      item.waybillNumber.toLowerCase().includes(q) ||
      item.clientName.toLowerCase().includes(q) ||
      item.plateNumber.toLowerCase().includes(q) ||
      item.stop.storeName.toLowerCase().includes(q) ||
      (item.driverName && item.driverName.toLowerCase().includes(q)) ||
      (item.stop.documentRef && item.stop.documentRef.toLowerCase().includes(q))
    );
  }, [flattenedStops, filterStatus, bufferedQuery]);

  const [podPage, setPodPage] = useState(1);
  const POD_PAGE_SIZE = 10;
  const podPageCount = Math.max(1, Math.ceil(filteredStops.length / POD_PAGE_SIZE));
  const isInitialPodParamsParsed = useRef(false);

  useEffect(() => {
    if (isInitialPodParamsParsed.current) {
      setPodPage(1);
    }
  }, [filterStatus, range, bufferedQuery]);

  useEffect(() => {
    if (isInitialPodParamsParsed.current) return;
    isInitialPodParamsParsed.current = true;
    const params = new URLSearchParams(window.location.search);
    const searchParam = params.get("search");
    if (searchParam) {
      resetSearch(searchParam);
    }
    const statusParam = params.get("status");
    if (statusParam === "All Drop-offs" || statusParam === "POD Attached" || statusParam === "Pending POD" || statusParam === "Missing POD") {
      setFilterStatus(statusParam === "Missing POD" ? "Pending POD" : statusParam);
    }
    const pageParam = params.get("page");
    if (pageParam && Number(pageParam) > 1) {
      setPodPage(Number(pageParam));
    }
    const dateFromParam = params.get("dateFrom");
    const dateToParam = params.get("dateTo");
    if (dateFromParam !== null || dateToParam !== null) {
      setRange({
        startDate: dateFromParam ? parseDateValue(dateFromParam) : null,
        endDate: dateToParam ? parseDateValue(dateToParam) : null,
      });
    }
  }, [setRange, resetSearch]);

  function buildCurrentPodUrl(): string {
    const params = new URLSearchParams();
    if (searchQuery.trim()) params.set("search", searchQuery.trim());
    if (filterStatus !== "All Drop-offs") params.set("status", filterStatus);
    if (podPage > 1) params.set("page", String(podPage));
    if (range.startDate) params.set("dateFrom", toDateKey(range.startDate));
    if (range.endDate) params.set("dateTo", toDateKey(range.endDate));
    const qs = params.toString();
    return qs ? `/pod-documents?${qs}` : "/pod-documents";
  }

  const paginatedStops = useMemo(() => {
    const start = (podPage - 1) * POD_PAGE_SIZE;
    return filteredStops.slice(start, start + POD_PAGE_SIZE);
  }, [filteredStops, podPage]);

  const counts = useMemo(() => {
    const attached = flattenedStops.filter((item) => item.hasPod).length;
    const missing = flattenedStops.length - attached;
    return { total: flattenedStops.length, attached, missing };
  }, [flattenedStops]);

  async function openDocModal(item: (typeof flattenedStops)[number]) {
    setInspectingStop(item);
    setDocDetail(null);
    setDocActionError(null);
    setUploadFile(null);
    setDocLoading(true);

    try {
      const res = await fetch(`/api/deliveries/documents?deliveryId=${item.tripId}&dropoffId=${item.stop.id}`);
      const data = await res.json();
      if (res.ok && data.ok) {
        setDocDetail(data.document);
      } else {
        setDocDetail({ status: "Error", downloadUrl: null, storageError: data?.message ?? "The POD record could not be loaded." });
      }
    } catch {
      setDocDetail({ status: "Error", downloadUrl: null, storageError: "The server could not be reached." });
    } finally {
      setDocLoading(false);
    }
  }

  async function handleUploadDocument() {
    if (!inspectingStop || !uploadFile || docSubmitting) return;

    setDocSubmitting(true);
    setDocActionError(null);

    const formData = new FormData();
    formData.append("deliveryId", inspectingStop.tripId);
    formData.append("dropoffId", inspectingStop.stop.id);
    formData.append("action", "upload");
    formData.append("file", uploadFile);

    try {
      const res = await fetch("/api/deliveries/documents", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.message ?? "Failed to upload document.");
      }

      const docRef = uploadFile.name;
      const downloadUrl = data.document?.downloadUrl ?? null;

      setDeliveries((current) =>
        current.map((trip) =>
          trip.id === inspectingStop.tripId
            ? (() => {
                const nextDropoffs = trip.dropoffs.map((stop) =>
                  stop.id === inspectingStop.stop.id
                    ? {
                        ...stop,
                        podSubmitted: true,
                        supportingDocsComplete: true,
                        documentRef: docRef,
                      }
                    : stop,
                );
                const updated = {
                  ...trip,
                  version: trip.version + 1,
                  dropoffs: nextDropoffs,
                  podStatus: derivePodVerificationStatus(nextDropoffs),
                };
                upsertBrowserPreviewDelivery(updated);
                return updated;
              })()
            : trip,
        ),
      );

      if (downloadUrl) {
        setDocDetail({
          filename: docRef,
          downloadUrl,
          status: "Attached",
        });
      }
      setInspectingStop((prev) =>
        prev
          ? {
              ...prev,
              hasPod: true,
              stop: {
                ...prev.stop,
                podSubmitted: true,
                supportingDocsComplete: true,
                documentRef: docRef,
              },
            }
          : null,
      );
      setUploadFile(null);

      setFeedback({
        tone: "success",
        text: `Uploaded POD document for ${getLocationLabel(inspectingStop.stop)} (${inspectingStop.waybillNumber}).`,
      });
      setInspectingStop(null);
    } catch (err) {
      setDocActionError(err instanceof Error ? err.message : "Error uploading document.");
    } finally {
      setDocSubmitting(false);
    }
  }

  return (
    <>
      <OperationalTopbar contextLabel="POD & Supporting Documents" />

      <div className="content-wrap">
        <header className="page-intro">
          <div>
            <h1>POD Documents</h1>
            <p className="subtitle">
              Proof of delivery files by drop-off.
            </p>
          </div>
        </header>

        {feedback ? (
          <section className="notice" role={feedback.tone === "error" ? "alert" : "status"}>
            <span className="notice-icon" aria-hidden="true">
              {feedback.tone === "error" ? "!" : "i"}
            </span>
            <div>
              <strong>
                {feedback.tone === "error" ? "Error:" : "Document Saved:"}
              </strong>
              <span>{feedback.text}</span>
            </div>
            <button
              type="button"
              aria-label="Dismiss message"
              title="Dismiss"
              onClick={() => setFeedback(null)}
            >
              ×
            </button>
          </section>
        ) : null}

        <section className="stat-grid" aria-label="POD document totals">
          <article className="stat-card">
            <span className="stat-label">DROP-OFFS</span>
            <strong>{counts.total}</strong>
            <span className="stat-meta">{deliveries.length} completed trips</span>
          </article>
          <article className="stat-card">
            <span className="stat-label">POD ATTACHED</span>
            <strong>{counts.attached}</strong>
            <span className="stat-meta positive">Verified files</span>
          </article>
          <article className="stat-card">
            <span className="stat-label">PENDING POD</span>
            <strong>{counts.missing}</strong>
            <span className={`stat-meta ${counts.missing > 0 ? "warning" : "positive"}`}>
              {counts.missing > 0
                ? "Upload pending"
                : "Complete"}
            </span>
          </article>
        </section>

        <section className={`records-card${loading ? " is-loading" : ""}`} aria-label="Store POD document repository">
          <div className="records-heading">
            <div>
              <h2>Drop-off Documents</h2>
            </div>
            <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap", flex: 1, justifyContent: "flex-end" }}>
              <label className={`search-box${isSearchBuffering ? " is-buffering" : ""}`} style={{ maxWidth: "340px", flex: 1, minWidth: "220px" }}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
                <input
                  type="search"
                  placeholder="Search waybill, client, plate, store..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  aria-label="Search drop-off documents"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    className="search-clear-btn"
                    onClick={clearSearch}
                    aria-label="Clear search"
                  >
                    ×
                  </button>
                ) : null}
              </label>
              <GlobalDateRangePicker />
              <RoundedSelect
                value={filterStatus}
                options={["All Drop-offs", "POD Attached", "Pending POD"]}
                onChange={setFilterStatus}
                ariaLabel="Filter drop-offs by document status"
              />
            </div>
          </div>

          {loadError ? (
            <div className="empty-state" role="alert">
              <strong>POD records are unavailable</strong>
              <span>{loadError}</span>
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Waybill</th>
                    <th>Date</th>
                    <th>Client</th>
                    <th>Truck</th>
                    <th>Drop-off & Store Name</th>
                    <th>POD Status</th>
                    <th>Document Reference</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="table-empty-cell">
                        <div className="empty-state minimal" role="status">
                          <strong className="empty-state-title">Loading documents…</strong>
                          <span className="empty-state-desc">Retrieving completed deliveries and store-level document attachments.</span>
                        </div>
                      </td>
                    </tr>
                  ) : filteredStops.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="table-empty-cell">
                        <div className="empty-state minimal" title="No drop-offs match the selected document filter or date range">
                          <strong className="empty-state-title">
                            {bufferedQuery.trim() ? `No drop-offs match "${searchQuery.trim()}"` : "No drop-offs match this view"}
                          </strong>
                          <span className="empty-state-desc">
                            {bufferedQuery.trim()
                              ? "Try searching for a different keyword or clear the search input."
                              : "Change the document filter or selected date range."}
                          </span>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    paginatedStops.map((item) => (
                    <tr
                      key={item.stop.id}
                      className="record-row"
                      tabIndex={0}
                      aria-label={`View POD for ${getLocationLabel(item.stop)}, ${item.waybillNumber}`}
                      onClick={() => void openDocModal(item)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          void openDocModal(item);
                        }
                      }}
                    >
                      <td>
                        <strong>{item.waybillNumber}</strong>
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <small>{item.deliveryDate}</small>
                      </td>
                      <td>{item.clientName}</td>
                      <td className="truck-code">{item.plateNumber}</td>
                      <td>
                        <strong>#{item.stop.sequence} · {getLocationLabel(item.stop)}</strong>
                        <br />
                        <small>{item.stop.destinationArea}</small>
                      </td>
                      <td>
                        <span
                          className={`pod-status ${
                            item.hasPod ? "attached" : "missing"
                          }`}
                          title={item.hasPod ? "POD attached" : "Pending POD"}
                        >
                          <i aria-hidden="true" />
                          {item.hasPod ? "Attached" : "Pending"}
                        </span>
                      </td>
                      <td title={item.stop.documentRef ? `Document: ${item.stop.documentRef}` : "Pending upload"}>
                        {item.stop.documentRef || <span className="text-muted" title="Pending upload">—</span>}
                      </td>
                    </tr>
                  )))}
                </tbody>
              </table>
            </div>
          )}
          {filteredStops.length > 0 ? (
            <TablePagination
              page={podPage}
              pageCount={podPageCount}
              totalItems={filteredStops.length}
              pageSize={POD_PAGE_SIZE}
              onPageChange={setPodPage}
              itemLabel="drop-offs"
              itemCountInPage={paginatedStops.length}
            />
          ) : null}
        </section>
      </div>

      {inspectingStop && typeof document !== "undefined"
        ? createPortal(
            <div className="routex-dialog-layer" role="dialog" aria-modal="true" aria-labelledby="doc-dialog-title" style={{ zIndex: 1000 }}>
              <div className="routex-dialog-backdrop" onClick={() => !docSubmitting && setInspectingStop(null)} />
              <div className="routex-dialog">
            <header className="routex-dialog-header">
              <div>
                <h2 id="doc-dialog-title">Proof of Delivery Document</h2>
                <p>
                  Drop-off #{inspectingStop.stop.sequence} · {getLocationLabel(inspectingStop.stop)} ({inspectingStop.waybillNumber})
                </p>
              </div>
              <button
                type="button"
                className="routex-dialog-close"
                onClick={() => !docSubmitting && setInspectingStop(null)}
                aria-label="Close document dialog"
                title="Close (Esc)"
              >
                ×
              </button>
            </header>

            <div className="routex-dialog-body">
              {docActionError ? (
                <div className="delivery-form-alert" role="alert">
                  {docActionError}
                </div>
              ) : null}

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", background: "var(--glass-surface)", padding: "14px", borderRadius: "12px", fontSize: "12px" }}>
                <div><strong>Client:</strong> {inspectingStop.clientName}</div>
                <div><strong>Truck:</strong> {inspectingStop.plateNumber}</div>
                <div><strong>Date:</strong> {inspectingStop.deliveryDate}</div>
                <div><strong>Destination:</strong> {inspectingStop.stop.destinationArea}</div>
                <div style={{ gridColumn: "1 / -1" }}>
                  <strong>POD Status:</strong>{" "}
                  <span className={`pod-status ${inspectingStop.hasPod ? "attached" : "missing"}`}>
                    <i aria-hidden="true" />
                    {inspectingStop.hasPod ? "Attached" : "Missing"}
                  </span>
                </div>
              </div>

              {docLoading ? (
                <div className="pod-preview-loading" role="status">
                  <span className="detail-status warning">Loading document preview…</span>
                </div>
              ) : null}

              {!docLoading && !inspectingStop.hasPod ? (
                <div
                  className="pod-empty-display"
                  role="status"
                  title="Awaiting POD upload"
                >
                  <div className="pod-empty-icon" aria-hidden="true">
                    <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                      <polyline points="14 2 14 8 20 8" />
                      <line x1="9" y1="15" x2="15" y2="15" />
                    </svg>
                  </div>
                  <div className="pod-empty-content">
                    <h4>No Proof of Delivery Attached</h4>
                    <p>No document uploaded for Drop-off #{inspectingStop.stop.sequence} ({getLocationLabel(inspectingStop.stop)}).</p>
                    {canManage ? (
                      <span className="pod-empty-hint">Upload receipt or signed document below.</span>
                    ) : (
                      <span className="pod-empty-hint">Awaiting upload by Operations or Admin.</span>
                    )}
                  </div>
                </div>
              ) : null}

              {!docLoading && inspectingStop.hasPod && docDetail?.downloadUrl ? (
                <div className="delivery-document-viewer" aria-label="Proof of delivery document view">
                  <div className="delivery-document-viewer-header">
                    <div>
                      <strong>{docDetail.filename || inspectingStop.stop.documentRef || "Attached POD"}</strong>
                      <span>Proof of delivery document</span>
                    </div>
                    <span className="detail-status success">Attached</span>
                  </div>

                  <div className="pod-preview-viewport">
                    {isImageDocument(docDetail.downloadUrl, docDetail.filename || inspectingStop.stop.documentRef) ? (
                      <img
                        src={docDetail.downloadUrl}
                        alt={`POD for ${getLocationLabel(inspectingStop.stop)}`}
                        className="pod-preview-image"
                        onClick={() =>
                          setFullscreenImage({
                            url: docDetail.downloadUrl!,
                            title: `Proof of Delivery · ${getLocationLabel(inspectingStop.stop)}`,
                            subtitle: `Waybill #${inspectingStop.waybillNumber} · Drop-off #${inspectingStop.stop.sequence}`,
                            filename: docDetail.filename || inspectingStop.stop.documentRef || "pod.pdf",
                            deliveryId: inspectingStop.tripId,
                            dropoffId: inspectingStop.stop.id,
                            notes: inspectingStop.stop.notes ?? undefined,
                          })
                        }
                        style={{ cursor: "pointer" }}
                        title="View photo"
                      />
                    ) : (
                      <iframe
                        title={`POD for ${getLocationLabel(inspectingStop.stop)}`}
                        src={docDetail.downloadUrl}
                        className="pod-preview-iframe"
                      />
                    )}
                    <div className="pod-action-toolbar">
                      <button
                        type="button"
                        className="secondary-button"
                        title="View POD"
                        style={{ padding: "6px 12px", fontSize: "12px", display: "inline-flex", alignItems: "center", gap: "6px" }}
                        onClick={() =>
                          setFullscreenImage({
                            url: docDetail.downloadUrl!,
                            title: `Proof of Delivery · ${getLocationLabel(inspectingStop.stop)}`,
                            subtitle: `Waybill #${inspectingStop.waybillNumber} · Drop-off #${inspectingStop.stop.sequence}`,
                            filename: docDetail.filename || inspectingStop.stop.documentRef || "pod.pdf",
                            deliveryId: inspectingStop.tripId,
                            dropoffId: inspectingStop.stop.id,
                            notes: inspectingStop.stop.notes ?? undefined,
                          })
                        }
                      >
                        <svg
                          width="13"
                          height="13"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7Z" />
                          <circle cx="12" cy="12" r="3" />
                        </svg>
                        <span>View in Popup</span>
                      </button>
                      <button
                        type="button"
                        className="secondary-button"
                        title="Download POD"
                        style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}
                        onClick={() => void triggerDocumentDownload(docDetail.downloadUrl!, docDetail.filename || inspectingStop.stop.documentRef || "pod.pdf")}
                      >
                        <svg
                          width="13"
                          height="13"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                          <polyline points="7 10 12 15 17 10" />
                          <line x1="12" y1="15" x2="12" y2="3" />
                        </svg>
                        <span>Download File</span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}

              {!docLoading && inspectingStop.hasPod && !docDetail?.downloadUrl ? (
                <div className="pod-preview-fallback">
                  <p>
                    {docDetail?.status === "Missing"
                      ? <>This Location is marked as having a POD (<strong>{inspectingStop.stop.documentRef || "no file name"}</strong>), but no stored file was found. Upload the POD again to restore it.</>
                      : <>The POD file (<strong>{docDetail?.filename || inspectingStop.stop.documentRef}</strong>) could not be opened{docDetail?.storageError ? <>: {docDetail.storageError}</> : "."}</>}
                  </p>
                </div>
              ) : null}

              {canManage ? (
                <div className="routex-dialog-field">
                  <label htmlFor="pod-upload-input">Upload / Replace POD Document (PDF, PNG, JPG up to 10MB)</label>
                  <input
                    id="pod-upload-input"
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg"
                    onChange={(e) => {
                      const files = e.target.files;
                      if (files && files[0]) setUploadFile(files[0]);
                    }}
                  />
                </div>
              ) : (
                <p style={{ fontSize: "12px", color: "var(--color-text-muted)", margin: 0 }}>
                  View-only mode ({actor.roleLabel}). Document uploads require Operations or Admin.
                </p>
              )}
            </div>

            <footer className="routex-dialog-footer" style={{ justifyContent: "space-between" }}>
              <Link
                className="secondary-button"
                href={withReturnContext(
                  `/deliveries/${encodeURIComponent(inspectingStop.tripId)}`,
                  buildCurrentPodUrl(),
                  "POD Documents",
                )}
              >
                View Delivery →
              </Link>

              <div style={{ display: "inline-flex", gap: "10px", alignItems: "center" }}>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={docSubmitting}
                  onClick={() => setInspectingStop(null)}
                >
                  Close
                </button>

                {canManage && uploadFile ? (
                  <button
                    type="button"
                    className="primary-action-button"
                    disabled={docSubmitting}
                    onClick={handleUploadDocument}
                  >
                    {docSubmitting ? "Uploading…" : "Upload Document"}
                  </button>
                ) : null}
              </div>
            </footer>
          </div>
        </div>,
        document.body,
      ) : null}

      <ImageViewerModal
        isOpen={Boolean(fullscreenImage)}
        onClose={() => setFullscreenImage(null)}
        imageUrl={fullscreenImage?.url ?? ""}
        title={fullscreenImage?.title ?? ""}
        subtitle={fullscreenImage?.subtitle}
        filename={fullscreenImage?.filename}
        notes={fullscreenImage?.notes}
        onSaveNotes={
          fullscreenImage?.dropoffId
            ? (notes) => {
                const trimmed = notes.trim();
                const { deliveryId, dropoffId } = fullscreenImage;
                if (deliveryId && dropoffId && typeof window !== "undefined") {
                  try {
                    if (trimmed) {
                      localStorage.setItem(`routex-pod-note:${deliveryId}:${dropoffId}`, trimmed);
                    } else {
                      localStorage.removeItem(`routex-pod-note:${deliveryId}:${dropoffId}`);
                    }
                  } catch {
                    // ignore
                  }
                }
                setFullscreenImage((prev) => (prev ? { ...prev, notes: trimmed } : null));
                if (inspectingStop && inspectingStop.stop.id === dropoffId) {
                  setInspectingStop({
                    ...inspectingStop,
                    stop: { ...inspectingStop.stop, notes: trimmed || null },
                  });
                }
                setDeliveries((prev) =>
                  prev.map((d) => {
                    if (d.id !== deliveryId) return d;
                    return {
                      ...d,
                      dropoffs: d.dropoffs.map((s) =>
                        s.id === dropoffId ? { ...s, notes: trimmed || null } : s,
                      ),
                    };
                  }),
                );
              }
            : undefined
        }
        canEditNotes={canManage}
        notesPlaceholder="Add drop-off POD remarks (e.g. store manager received, stamp verified, condition good)..."
      />
    </>
  );
}
