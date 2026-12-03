"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, use, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { useAuthenticatedActor } from "@/components/auth-context";
import { ConfirmDeliveryDeletionDialog } from "@/components/confirm-delivery-deletion-dialog";
import { DeliveryDropoffTimeline } from "@/components/delivery-dropoff-timeline";
import { DeliveryFinancialBreakdown } from "@/components/delivery-financial-breakdown";
import { DeliveryNavigator } from "@/components/delivery-navigator";
import { DeliverySupportingDocumentsPane } from "@/components/delivery-supporting-documents-pane";
import { DeliveryTruckInfoSection } from "@/components/delivery-truck-info-section";
import { DeliveryAttentionModal } from "@/components/delivery-attention-flags";
import {
  countUnresolvedDeliveryAttentionFlags,
  DELIVERY_FLAGS_CHANGED_EVENT,
} from "@/features/deliveries/delivery-attention-flags";
import {
  isDateInRange,
  parseDateValue,
  useGlobalDateRange,
} from "@/components/global-date-range-picker";
import { ImageViewerModal } from "@/components/image-viewer-modal";
import { OperationalTopbar } from "@/components/operational-topbar";
import {
  derivePodVerificationStatus,
  type DeliveryStoreDropoff,
  getTripTotalDropoffs,
  isDeliveryCancelled,
  isDeliveryFinanciallyComplete,
  isDeliveryIncomplete,
  getLocationLabel,
} from "@/features/deliveries/delivery-domain";
import { deleteDeliveryRecord } from "@/features/deliveries/delivery-deletion-client";
import { sortDeliveryLedgerItems } from "@/features/deliveries/delivery-sort";
import type { DeliveryLedgerItem } from "@/features/deliveries/server/delivery-repository";
import {
  BROWSER_PREVIEW_DELIVERIES_CHANGED,
  readBrowserPreviewDeliveries,
  upsertBrowserPreviewDelivery,
} from "@/features/deliveries/browser-preview-deliveries";
import { usePersistedDeliveries } from "@/features/deliveries/use-persisted-deliveries";
import { canManageDocuments, subjectHasPermission } from "@/lib/auth/rbac";
import { formatPeso } from "@/lib/format";
import {
  resolveReturnTarget,
  withReturnContext,
} from "@/lib/navigation/return-context";

export default function DeliveryDetailsPageWrapper({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<div className="loading-state">Loading delivery details…</div>}>
      <DeliveryDetailsPageContent params={params} />
    </Suspense>
  );
}

function DeliveryDetailsPageContent({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const actor = useAuthenticatedActor();
  // SRS v2.1 Clarification 6: delivery-edit permission is enough to edit or cancel a delivery.
  const canWrite = subjectHasPermission(actor, "deliveries:edit");
  const canManageDocs = canManageDocuments(actor);

  const { id } = use(params);
  let decodedId = id;
  try {
    decodedId = decodeURIComponent(id);
  } catch {
    // Keep raw id if decoding fails
  }
  const normalizedId = decodedId.trim();

  const { range } = useGlobalDateRange();

  // Read filter, sort, and context passed from the caller (Deliveries ledger, Truck Details, Dashboard, etc.)
  const fromSource = searchParams.get("from");
  const singleTruckParam = searchParams.get("truck");
  const isFromTruck = fromSource === "truck" || Boolean(singleTruckParam && fromSource !== "deliveries");
  const isFromDashboard = fromSource === "dashboard";
  const isAttentionMode = searchParams.get("attention") === "1";
  const returnToParam = searchParams.get("returnTo");
  const returnLabelParam = searchParams.get("returnLabel");

  const dateFromParam = searchParams.get("dateFrom");
  const dateToParam = searchParams.get("dateTo");

  // Effective reporting range: prefer explicitly passed date range from URL, fallback to global
  const effectiveRange = useMemo(() => {
    if (dateFromParam || dateToParam) {
      return {
        startDate: dateFromParam ? parseDateValue(dateFromParam) : null,
        endDate: dateToParam ? parseDateValue(dateToParam) : null,
      };
    }
    return range;
  }, [dateFromParam, dateToParam, range]);

  const { deliveries: allDeliveries, loading: deliveriesLoading } = usePersistedDeliveries(effectiveRange, { allPages: true });

  const [delivery, setDelivery] = useState<DeliveryLedgerItem | null>(null);
  const [deliveryToDelete, setDeliveryToDelete] = useState<DeliveryLedgerItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [activeStopId, setActiveStopId] = useState<string | null>(null);
  const [unresolvedFlagCount, setUnresolvedFlagCount] = useState(0);
  const [isFlagsModalOpen, setIsFlagsModalOpen] = useState(false);
  const [isEditingNotes, setIsEditingNotes] = useState(false);
  const [noteDraft, setNoteDraft] = useState("");
  const [savingNotes, setSavingNotes] = useState(false);
  const [isTogglingCancelled, setIsTogglingCancelled] = useState(false);
  const noteTextareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (isEditingNotes && noteTextareaRef.current) {
      noteTextareaRef.current.focus({ preventScroll: true });
    }
  }, [isEditingNotes]);
  const [viewingImage, setViewingImage] = useState<{
    url: string;
    title: string;
    subtitle?: string;
    filename?: string;
    stopId?: string;
    notes?: string;
  } | null>(null);

  useEffect(() => {
    if (!delivery?.id) return;
    function updateCount() {
      if (delivery) {
        setUnresolvedFlagCount(countUnresolvedDeliveryAttentionFlags(delivery.id));
      }
    }
    updateCount();
    window.addEventListener(DELIVERY_FLAGS_CHANGED_EVENT, updateCount);
    window.addEventListener("storage", updateCount);
    return () => {
      window.removeEventListener(DELIVERY_FLAGS_CHANGED_EVENT, updateCount);
      window.removeEventListener("storage", updateCount);
    };
  }, [delivery?.id]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      if (params.get("updated") === "1" || params.get("updated") === "true") {
        setFeedbackMessage("Delivery updated successfully.");
        toast.success("Delivery updated", {
          description: "Trip changes saved successfully.",
        });
        params.delete("updated");
        const remaining = params.toString();
        window.history.replaceState(
          {},
          "",
          `${window.location.pathname}${remaining ? `?${remaining}` : ""}`,
        );
      }
    }
  }, []);

  // Sync active delivery when id or allDeliveries changes, prioritizing the latest version
  useEffect(() => {
    const previewMatched = readBrowserPreviewDeliveries().find(
      (d) => d.id === normalizedId || d.waybillNumber === normalizedId,
    );
    const repoMatched = allDeliveries.find(
      (d) => d.id === normalizedId || d.waybillNumber === normalizedId,
    );

    let matched: DeliveryLedgerItem | undefined;
    if (previewMatched && repoMatched) {
      matched =
        (previewMatched.version ?? 1) >= (repoMatched.version ?? 1)
          ? previewMatched
          : repoMatched;
    } else {
      matched = previewMatched ?? repoMatched;
    }

    if (matched) {
      setDelivery(matched);
      return;
    }

    // 2. Fallback to direct API lookup if not in preview list
    if (!deliveriesLoading) {
      let isMounted = true;
      fetch(`/api/deliveries?search=${encodeURIComponent(normalizedId)}&pageSize=10`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!isMounted) return;
          const found = (data?.items as DeliveryLedgerItem[] | undefined)?.find(
            (d) => d.id === normalizedId || d.waybillNumber === normalizedId,
          );
          if (found) {
            setDelivery(found);
            upsertBrowserPreviewDelivery(found);
          } else {
            setDelivery(null);
          }
        })
        .catch(() => {
          if (isMounted) setDelivery(null);
        });

      return () => {
        isMounted = false;
      };
    }
  }, [allDeliveries, deliveriesLoading, normalizedId]);

  // Reactive listener for local delivery edits across tabs and preview cache
  useEffect(() => {
    function handlePreviewDeliveriesChanged() {
      const updated = readBrowserPreviewDeliveries().find(
        (d) => d.id === normalizedId || d.waybillNumber === normalizedId,
      );
      if (updated) {
        setDelivery(updated);
      }
    }
    window.addEventListener(BROWSER_PREVIEW_DELIVERIES_CHANGED, handlePreviewDeliveriesChanged);
    return () => {
      window.removeEventListener(BROWSER_PREVIEW_DELIVERIES_CHANGED, handlePreviewDeliveriesChanged);
    };
  }, [normalizedId]);

  // Read filter and sort context passed from the caller
  const searchQuery = searchParams.get("search") || searchParams.get("q") || "";
  const statusFilter = searchParams.get("status") || "all";
  const sortParam = searchParams.get("sort") || "delivery_date:desc";
  const clientsFilter = useMemo(() => {
    const raw = searchParams.get("clients");
    return raw ? raw.split(",").filter(Boolean) : [];
  }, [searchParams]);
  const trucksFilter = useMemo(() => {
    const raw = searchParams.get("trucks");
    return raw ? raw.split(",").filter(Boolean) : [];
  }, [searchParams]);

  // Helper to normalize truck plate comparison
  function normalizePlate(p?: string | null): string {
    return (p ?? "").trim().replace(/[\s-]+/g, "").toUpperCase();
  }

  // Compute filtered and sorted deliveries for the Delivery Navigator
  const navigatorDeliveries = useMemo(() => {
    let list = [...allDeliveries];

    // If opened from a truck's delivery list, strictly filter to that truck only
    if (isFromTruck && singleTruckParam) {
      const cleanPlate = normalizePlate(singleTruckParam);
      list = list.filter((item) => normalizePlate(item.plateNumber) === cleanPlate);
    } else if (isFromDashboard && isAttentionMode) {
      // If opened from Dashboard Attention Needed, filter to incomplete deliveries
      list = list.filter((d) => isDeliveryIncomplete(d) || !isDeliveryFinanciallyComplete(d));
    } else {
      // If opened from Deliveries ledger, apply clients and trucks multi-filters
      if (clientsFilter.length > 0) {
        list = list.filter((d) => clientsFilter.includes(d.clientName) || clientsFilter.includes(d.clientId));
      }
      if (trucksFilter.length > 0) {
        list = list.filter((d) => {
          const itemPlate = normalizePlate(d.plateNumber);
          return trucksFilter.some((t) => normalizePlate(t) === itemPlate);
        });
      }
    }

    // Filter by date range if explicitly provided in query params
    if (dateFromParam || dateToParam) {
      list = list.filter((item) => isDateInRange(item.deliveryDate, effectiveRange));
    }

    // Search query filter
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter((item) => {
        const waybill = (item.waybillNumber || "").toLowerCase();
        const client = (item.clientName || "").toLowerCase();
        const truck = (item.plateNumber || "").toLowerCase();
        const driver = (item.driverName || "").toLowerCase();
        const helper = (item.helperName || "").toLowerCase();
        const origin = (item.origin || "").toLowerCase();
        const stops = (item.dropoffs || []).some(
          (s) =>
            s.storeName.toLowerCase().includes(q) ||
            s.destinationArea.toLowerCase().includes(q),
        );
        return (
          waybill.includes(q) ||
          client.includes(q) ||
          truck.includes(q) ||
          driver.includes(q) ||
          helper.includes(q) ||
          origin.includes(q) ||
          stops
        );
      });
    }

    // Status filter
    if (statusFilter === "completed") {
      list = list.filter((d) => !isDeliveryIncomplete(d) && isDeliveryFinanciallyComplete(d));
    } else if (statusFilter === "incomplete") {
      list = list.filter((d) => isDeliveryIncomplete(d) || !isDeliveryFinanciallyComplete(d));
    }

    // Ensure currently selected delivery is included if it belongs to this truck/context
    if (delivery && !list.some((d) => d.id === delivery.id)) {
      if (!isFromTruck || normalizePlate(delivery.plateNumber) === normalizePlate(singleTruckParam)) {
        list.push(delivery);
      }
    }

    // Sort matching exact ledger/truck/dashboard list order
    const [sortField, direction] = sortParam.split(":") as [string, "asc" | "desc"];
    const sorted = sortDeliveryLedgerItems(list, sortField, direction || "desc");

    if (isFromDashboard && !isAttentionMode) {
      const topRecent = sorted.slice(0, 6);
      if (delivery && !topRecent.some((d) => d.id === delivery.id)) {
        topRecent.push(delivery);
      }
      return topRecent;
    }

    return sorted;
  }, [
    allDeliveries,
    clientsFilter,
    dateFromParam,
    dateToParam,
    delivery,
    effectiveRange,
    isAttentionMode,
    isFromDashboard,
    isFromTruck,
    searchQuery,
    singleTruckParam,
    sortParam,
    statusFilter,
    trucksFilter,
  ]);

  // Return URL and label preserving complete caller context
  const { href: backHref, label: backLabel } = useMemo(() => {
    let fallbackHref = "/deliveries";
    let fallbackLabel = "Back to Deliveries";

    if (isFromTruck && singleTruckParam) {
      const returnParams = new URLSearchParams();
      if (dateFromParam) returnParams.set("dateFrom", dateFromParam);
      if (dateToParam) returnParams.set("dateTo", dateToParam);
      const truckPage = searchParams.get("truckPage") || searchParams.get("page");
      if (truckPage && Number(truckPage) > 1) {
        returnParams.set("page", truckPage);
      }
      if (sortParam) {
        returnParams.set("sort", sortParam);
      }
      const qs = returnParams.toString();
      fallbackHref = `/truck-profitability/${encodeURIComponent(singleTruckParam)}${qs ? `?${qs}` : ""}`;
      fallbackLabel = `Back to ${singleTruckParam}`;
    } else if (isFromDashboard) {
      const dashParams = new URLSearchParams();
      if (dateFromParam) dashParams.set("dateFrom", dateFromParam);
      if (dateToParam) dashParams.set("dateTo", dateToParam);
      if (sortParam) dashParams.set("deliverySort", sortParam);
      const qs = dashParams.toString();
      fallbackHref = `/dashboard${qs ? `?${qs}` : ""}`;
      fallbackLabel = "Back to Dashboard";
    } else {
      const ledgerParams = new URLSearchParams(searchParams.toString());
      ledgerParams.delete("returnTo");
      ledgerParams.delete("returnLabel");
      ledgerParams.delete("from");
      const qs = ledgerParams.toString();
      fallbackHref = `/deliveries${qs ? `?${qs}` : ""}`;
      fallbackLabel = "Back to Deliveries";
    }

    return resolveReturnTarget({
      returnTo: returnToParam,
      returnLabel: returnLabelParam,
      fallbackHref,
      fallbackLabel,
    });
  }, [
    dateFromParam,
    dateToParam,
    isFromDashboard,
    isFromTruck,
    returnLabelParam,
    returnToParam,
    searchParams,
    singleTruckParam,
    sortParam,
  ]);

  const [switchDirection, setSwitchDirection] = useState<"next" | "prev" | "jump">("jump");

  function handleNavigateToDelivery(targetId: string, explicitDirection?: "next" | "prev" | "jump") {
    let dir = explicitDirection;
    if (!dir) {
      const currentIdx = navigatorDeliveries.findIndex(
        (d) => d.id === delivery?.id || d.waybillNumber === delivery?.id,
      );
      const targetIdx = navigatorDeliveries.findIndex(
        (d) => d.id === targetId || d.waybillNumber === targetId,
      );
      if (currentIdx !== -1 && targetIdx !== -1) {
        dir = targetIdx > currentIdx ? "next" : targetIdx < currentIdx ? "prev" : "jump";
      } else {
        dir = "jump";
      }
    }
    setSwitchDirection(dir);

    // Immediate reactive switch so the animation triggers smoothly without lag
    const nextDelivery =
      navigatorDeliveries.find((d) => d.id === targetId || d.waybillNumber === targetId) ??
      allDeliveries.find((d) => d.id === targetId || d.waybillNumber === targetId);

    if (nextDelivery) {
      setDelivery(nextDelivery);
    }

    // Preserve the exact query string context (caller, filters, sort, date range)
    const query = searchParams.toString();
    router.push(`/deliveries/${encodeURIComponent(targetId)}${query ? `?${query}` : ""}`, { scroll: false });
  }

  // Keyboard navigation for switching deliveries: Left/Right arrows and [/]
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      if (deliveryToDelete) {
        return;
      }

      const currentIndex = navigatorDeliveries.findIndex(
        (d) => d.id === delivery?.id || d.waybillNumber === delivery?.id,
      );
      if (currentIndex === -1) return;

      if ((e.key === "ArrowLeft" || e.key === "[") && currentIndex > 0) {
        e.preventDefault();
        handleNavigateToDelivery(navigatorDeliveries[currentIndex - 1].id, "prev");
      } else if (
        (e.key === "ArrowRight" || e.key === "]") &&
        currentIndex < navigatorDeliveries.length - 1
      ) {
        e.preventDefault();
        handleNavigateToDelivery(navigatorDeliveries[currentIndex + 1].id, "next");
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [delivery?.id, delivery?.waybillNumber, deliveryToDelete, navigatorDeliveries]);

  async function handleConfirmDelete() {
    if (!deliveryToDelete || isDeleting) return;
    setIsDeleting(true);
    setDeleteError(null);

    try {
      await deleteDeliveryRecord(deliveryToDelete.id, deliveryToDelete.version);
      toast.success("Delivery deleted", {
        description: `Waybill #${deliveryToDelete.waybillNumber} was successfully deleted.`,
      });
      // Navigate back to the caller with preserved context
      router.push(backHref);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to delete delivery.";
      setDeleteError(msg);
      toast.error("Failed to delete delivery", {
        description: msg,
      });
      setIsDeleting(false);
    }
  }

  function handleTripUpdated(updatedTrip: DeliveryLedgerItem) {
    setDelivery(updatedTrip);
    upsertBrowserPreviewDelivery(updatedTrip);
    toast.success("Trip documents updated");
  }

  async function handleSaveNotes() {
    if (!delivery || savingNotes) return;
    setSavingNotes(true);
    const trimmed = noteDraft.trim() || null;
    const updatedTrip: DeliveryLedgerItem = {
      ...delivery,
      notes: trimmed,
      version: delivery.version + 1,
    };

    try {
      await fetch("/api/deliveries", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "correct_financials",
          deliveryId: delivery.id,
          expectedVersion: delivery.version ?? 1,
          idempotencyKey: crypto.randomUUID(),
          reason: "Updated trip notes",
          changes: {
            notes: trimmed,
          },
          fallbackRecord: delivery,
        }),
      });
    } catch {
      // preview/offline fallback
    }

    setDelivery(updatedTrip);
    upsertBrowserPreviewDelivery(updatedTrip);
    setIsEditingNotes(false);
    setSavingNotes(false);
    toast.success(trimmed ? "Trip note saved" : "Trip note cleared", {
      description: `Waybill #${delivery.waybillNumber} notes updated.`,
    });
  }

  async function handleViewPod(stop: DeliveryStoreDropoff) {
    if (!delivery) return;
    const cachedNote = typeof window !== "undefined"
      ? localStorage.getItem(`routex-pod-note:${delivery.id}:${stop.id}`)
      : null;
    const initialNote = stop.notes ?? cachedNote ?? "";

    let failureMessage = "The POD file could not be loaded. Please try again.";
    try {
      const res = await fetch(`/api/deliveries/documents?deliveryId=${delivery.id}&dropoffId=${stop.id}`);
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        message?: string;
        document?: { downloadUrl?: string | null; filename?: string | null; status?: string; storageError?: string | null };
      } | null;
      if (res.ok && data?.ok && data.document?.downloadUrl) {
        setViewingImage({
          url: data.document.downloadUrl,
          title: `Proof of Delivery · ${getLocationLabel(stop)}`,
          subtitle: `Waybill #${delivery.waybillNumber} · Drop-off #${stop.sequence} (${stop.destinationArea})`,
          filename: stop.documentRef || data.document.filename || "pod.pdf",
          stopId: stop.id,
          notes: initialNote,
        });
        return;
      }
      if (data?.ok && data.document?.status === "Missing") {
        failureMessage = "No POD file has been uploaded for this Location yet.";
      } else if (data?.document?.storageError) {
        failureMessage = `The stored POD file could not be opened: ${data.document.storageError}`;
      } else if (data?.message) {
        failureMessage = data.message;
      }
    } catch {
      // network failure: report below
    }
    toast.error("Unable to open POD", { description: failureMessage });
  }

  async function handleSavePodNotes(stopId: string, newNotes: string) {
    if (!delivery) return;
    const trimmed = newNotes.trim();

    if (typeof window !== "undefined") {
      try {
        if (trimmed) {
          localStorage.setItem(`routex-pod-note:${delivery.id}:${stopId}`, trimmed);
        } else {
          localStorage.removeItem(`routex-pod-note:${delivery.id}:${stopId}`);
        }
      } catch {
        // ignore storage write errors
      }
    }

    const updatedDropoffs = delivery.dropoffs.map((s) =>
      s.id === stopId ? { ...s, notes: trimmed || null } : s,
    );

    const updatedTrip: DeliveryLedgerItem = {
      ...delivery,
      dropoffs: updatedDropoffs,
      version: delivery.version + 1,
    };

    setDelivery(updatedTrip);
    upsertBrowserPreviewDelivery(updatedTrip);
    setViewingImage((prev) => (prev && prev.stopId === stopId ? { ...prev, notes: trimmed } : prev));

    try {
      await fetch("/api/deliveries", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "correct_financials",
          deliveryId: delivery.id,
          expectedVersion: delivery.version ?? 1,
          reason: "Update drop-off POD remarks",
          changes: { dropoffs: updatedDropoffs },
          fallbackRecord: updatedTrip,
        }),
      });
    } catch {
      // preview fallback already preserved
    }

    toast.success("POD note saved", {
      description: trimmed ? "Remarks recorded for this drop-off." : "Drop-off remarks cleared.",
    });
  }

  async function handleAttachPod(stopId: string, file: File) {
    if (!delivery) return;
    const stop = delivery.dropoffs.find((s) => s.id === stopId);
    const storeLabel = stop ? getLocationLabel(stop) : `Location`;

    try {
      const formData = new FormData();
      formData.append("deliveryId", delivery.id);
      formData.append("dropoffId", stopId);
      formData.append("action", "upload");
      formData.append("file", file);

      const response = await fetch("/api/deliveries/documents", {
        method: "POST",
        body: formData,
      });

      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        message?: string;
        document?: { filename?: string };
        dropoff?: Partial<DeliveryStoreDropoff>;
      } | null;

      if (!response.ok || (payload && payload.ok === false)) {
        toast.error("Failed to attach POD", {
          description: payload?.message ?? "Please verify the file format (PDF, PNG, JPG, WebP under 10MB).",
        });
        return;
      }

      const newFilename = payload?.dropoff?.documentRef ?? payload?.document?.filename ?? file.name;

      const nextDropoffs = delivery.dropoffs.map((s) => {
        if (s.id !== stopId) return s;
        return {
          ...s,
          podSubmitted: true,
          documentRef: newFilename,
        };
      });

      const updatedTrip: DeliveryLedgerItem = {
        ...delivery,
        version: delivery.version + 1,
        dropoffs: nextDropoffs,
        podStatus: derivePodVerificationStatus(nextDropoffs),
      };

      setDelivery(updatedTrip);
      upsertBrowserPreviewDelivery(updatedTrip);
      toast.success("POD attached", {
        description: `Attached ${file.name} to ${storeLabel}.`,
      });
    } catch {
      toast.error("Failed to attach POD", {
        description: "The upload could not reach the server. Check your connection and try again.",
      });
    }
  }

  // Not Found State
  if (!deliveriesLoading && !delivery) {
    return (
      <>
        <OperationalTopbar contextLabel="Deliveries / Record Not Found" showDateFilter={false} />
        <div className="content-wrap delivery-detail-page">
          <div className="delivery-detail-not-found records-card">
            <div className="not-found-icon" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
              <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
            </div>
            <h2>Delivery Record Not Found</h2>
            <p>
              The requested delivery record (<strong>{normalizedId}</strong>) could not be found. It may have been deleted or the link is invalid.
            </p>
            <Link href={backHref} className="primary-action-button">
              ← {backLabel}
            </Link>
          </div>
        </div>
      </>
    );
  }

  // Loading State
  if (!delivery) {
    return (
      <>
        <OperationalTopbar contextLabel="Deliveries / Loading" showDateFilter={false} />
        <div className="content-wrap delivery-detail-page">
          <div className="loading-state">Loading delivery record…</div>
        </div>
      </>
    );
  }

  const isCancelled = isDeliveryCancelled(delivery);
  const isIncomplete = !isCancelled && isDeliveryIncomplete(delivery);
  const isFinanciallyComplete = isDeliveryFinanciallyComplete(delivery);
  const isComplete = !isCancelled && !isIncomplete && isFinanciallyComplete;
  const totalDropoffs = getTripTotalDropoffs(delivery.dropoffs);

  async function handleToggleCancelled() {
    if (!delivery || isTogglingCancelled) return;
    const nextStatus = isCancelled ? "Completed" : "Cancelled";
    setIsTogglingCancelled(true);
    try {
      const response = await fetch("/api/deliveries", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "correct_financials",
          deliveryId: delivery.id,
          expectedVersion: delivery.version,
          reason: isCancelled
            ? "Restored cancelled delivery to active status"
            : "Tagged delivery as Cancelled",
          changes: { deliveryStatus: nextStatus },
          fallbackRecord: delivery,
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) {
        toast.error(payload?.message ?? "Could not update delivery status.");
        return;
      }
      const nextVersion =
        typeof payload?.result?.version === "number"
          ? payload.result.version
          : delivery.version + 1;
      const updatedDelivery: DeliveryLedgerItem = {
        ...delivery,
        deliveryStatus: nextStatus,
        version: nextVersion,
      };
      setDelivery(updatedDelivery);
      upsertBrowserPreviewDelivery(updatedDelivery);
      toast.success(
        isCancelled ? "Delivery restored" : "Delivery marked as Cancelled",
        {
          description: isCancelled
            ? "This delivery is active again and will be checked for missing items."
            : "Kept as a record, excluded from all financial totals, and no longer flagged as incomplete.",
        },
      );
    } catch {
      toast.error("Failed to update delivery status.");
    } finally {
      setIsTogglingCancelled(false);
    }
  }

  return (
    <>
      <OperationalTopbar contextLabel={`Deliveries / Waybill #${delivery.waybillNumber}`} showDateFilter={false} />

      <div className="content-wrap delivery-detail-page">
        {/* Top Control Bar: Back Link + Compact Delivery Navigator */}
        <div className="delivery-detail-subnav">
          <Link
            href={backHref}
            className="delivery-back-link"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="19" y1="12" x2="5" y2="12" />
              <polyline points="12 19 5 12 12 5" />
            </svg>
            <span>{backLabel}</span>
          </Link>

          {navigatorDeliveries.length > 0 ? (
            <DeliveryNavigator
              currentDeliveryId={delivery.id}
              deliveries={navigatorDeliveries}
              onNavigate={handleNavigateToDelivery}
            />
          ) : null}
        </div>

        {/* Animated Delivery Details Container */}
        <div
          key={delivery.id}
          className={`delivery-detail-animated-content is-${switchDirection}`}
        >
          {/* Feedback Alert Banner */}
        {feedbackMessage ? (
          <div className="notice" role="status" style={{ marginBottom: "18px" }}>
            <span className="notice-icon" aria-hidden="true">
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="20 6 9 17 4 12" />
              </svg>
            </span>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", width: "100%" }}>
              <span>{feedbackMessage}</span>
              <button
                type="button"
                onClick={() => setFeedbackMessage(null)}
                style={{ background: "none", border: "none", cursor: "pointer", color: "inherit", fontWeight: 700 }}
              >
                ×
              </button>
            </div>
          </div>
        ) : null}

        {/* Delivery Hero Banner */}
        <header className="delivery-hero-card records-card">
          <div className="delivery-hero-main">
            <div className="delivery-hero-eyebrow-row">
              <span className="waybill-tag">WAYBILL #{delivery.waybillNumber}</span>
              <span className="delivery-date-tag">Date: {delivery.deliveryDate}</span>
              {!isCancelled && !isIncomplete && delivery.financialFinalizedAt ? (
                <span
                  className="delivery-date-tag delivery-completed-tag"
                  title={`Finalized automatically on ${new Date(delivery.financialFinalizedAt).toLocaleString()}`}
                >
                  Completed: {new Date(delivery.financialFinalizedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
                </span>
              ) : null}
              {delivery.recordingDelayed ? (
                <span className="late-recording-pill" title="Recorded past the 3-working-day window">
                  Late Recording
                </span>
              ) : null}
            </div>

            <h1 className="delivery-hero-title">{delivery.clientName}</h1>

            <div className="delivery-hero-status-pills">
              <span
                className={`simple-hero-badge ${isCancelled ? "neutral" : isComplete ? "positive" : "warning"}`}
                title={
                  isCancelled
                    ? "Cancelled trip (expenses recorded; missing-item alerts suppressed)"
                    : !isComplete
                      ? `Incomplete: ${delivery.financialIntegrityIssues.join(", ") || "incomplete expenses"}`
                      : undefined
                }
              >
                {isCancelled ? (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="4.93" y1="4.93" x2="19.07" y2="19.07" />
                  </svg>
                ) : isComplete ? (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                ) : (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
                    <line x1="12" y1="9" x2="12" y2="13" />
                    <line x1="12" y1="17" x2="12.01" y2="17" />
                  </svg>
                )}
                <span>{isCancelled ? "Cancelled" : isComplete ? "Complete" : "Incomplete"}</span>
              </span>

              <span className="simple-hero-badge-sep">·</span>

              {(() => {
                const allPodsAttached =
                  delivery.podStatus === "Verified" ||
                  (delivery.dropoffs.length > 0 && delivery.dropoffs.every((stop) => stop.podSubmitted));
                return (
                  <span
                    className={`simple-hero-badge ${allPodsAttached ? "positive" : "neutral"}`}
                  >
                    {allPodsAttached ? (
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    ) : (
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <circle cx="12" cy="12" r="10" />
                        <line x1="12" y1="8" x2="12" y2="12" />
                      </svg>
                    )}
                    <span>{allPodsAttached ? "POD Attached" : "Pending POD"}</span>
                  </span>
                );
              })()}

              <span className="simple-hero-badge-sep">·</span>

              <span className="simple-hero-badge neutral">
                {totalDropoffs} {totalDropoffs === 1 ? "Drop-off" : "Drop-offs"}
                {totalDropoffs !== delivery.dropoffs.length ? ` (${delivery.dropoffs.length} ${delivery.dropoffs.length === 1 ? "Location" : "Locations"})` : ""}
              </span>

              <span className="simple-hero-badge-sep">·</span>

              <span className="simple-hero-badge neutral">
                Version {delivery.version}
              </span>

              {unresolvedFlagCount > 0 ? (
                <>
                  <span className="simple-hero-badge-sep">·</span>
                  <button
                    type="button"
                    onClick={() => setIsFlagsModalOpen(true)}
                    className="simple-hero-badge warning"
                    style={{
                      cursor: "pointer",
                      background: "rgba(245, 158, 11, 0.12)",
                      border: "1px solid rgba(245, 158, 11, 0.3)",
                      borderRadius: "6px",
                      padding: "2px 8px",
                      color: "var(--color-accent-deep, #b45309)",
                      fontWeight: 700,
                    }}
                    title="Click to view attention flags and missing items"
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
                        <line x1="4" y1="22" x2="4" y2="15" />
                      </svg>
                      {unresolvedFlagCount} {unresolvedFlagCount === 1 ? "Item Needs Attention" : "Items Need Attention"}
                    </span>
                  </button>
                </>
              ) : null}
            </div>
          </div>

          {canWrite ? (
            <div className="delivery-header-actions" style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
              <button
                type="button"
                className="truck-action-icon-btn"
                disabled={isTogglingCancelled}
                aria-label={isCancelled ? "Restore cancelled delivery" : "Mark delivery as Cancelled"}
                title={
                  isCancelled
                    ? "Restore delivery from Cancelled status"
                    : "Mark delivery as Cancelled (kept as a record, excluded from financial totals)"
                }
                style={
                  isCancelled
                    ? {
                        background: "rgba(100, 116, 139, 0.16)",
                        borderColor: "rgba(100, 116, 139, 0.4)",
                        color: "var(--color-text-primary)",
                      }
                    : undefined
                }
                onClick={handleToggleCancelled}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="10" />
                  <line x1="4.93" y1="4.93" x2="19.07" y2="19.07" />
                </svg>
              </button>
              <button
                type="button"
                className="truck-action-icon-btn"
                style={{ position: "relative" }}
                aria-label="Flag item for this delivery"
                title="Flag missing document or attention item for this delivery"
                onClick={() => setIsFlagsModalOpen(true)}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
                  <line x1="4" y1="22" x2="4" y2="15" />
                </svg>
                {unresolvedFlagCount > 0 ? (
                  <span
                    style={{
                      position: "absolute",
                      top: "-4px",
                      right: "-4px",
                      background: "var(--color-accent-deep, #b45309)",
                      color: "#ffffff",
                      borderRadius: "10px",
                      padding: "0 5px",
                      fontSize: "9px",
                      fontWeight: 700,
                      lineHeight: 1.4,
                    }}
                  >
                    {unresolvedFlagCount}
                  </span>
                ) : null}
              </button>
              <button
                type="button"
                className="truck-action-icon-btn"
                aria-label={`Edit delivery #${delivery.waybillNumber}`}
                title="Edit delivery"
                onClick={() => {
                  const qs = searchParams.toString();
                  const currentUrl = `/deliveries/${encodeURIComponent(delivery.id)}${qs ? `?${qs}` : ""}`;
                  router.push(
                    withReturnContext(
                      `/deliveries/${encodeURIComponent(delivery.id)}/edit`,
                      currentUrl,
                      `Waybill #${delivery.waybillNumber}`,
                    ),
                  );
                }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
                </svg>
              </button>
              {actor.role === "admin" && (
                <button
                  type="button"
                  className="truck-action-icon-btn danger"
                  aria-label={`Delete delivery #${delivery.waybillNumber}`}
                  title="Delete delivery"
                  onClick={() => {
                    setDeliveryToDelete(delivery);
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="3 6 5 6 21 6" />
                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                    <line x1="10" y1="11" x2="10" y2="17" />
                    <line x1="14" y1="11" x2="14" y2="17" />
                  </svg>
                </button>
              )}
            </div>
          ) : null}
        </header>

        {/* 1. Primary Financial Performance & Analytics Card (Full-Width, High Visibility) */}
        <section className="records-card delivery-section-card delivery-financial-analytics-card">
          <div className="section-card-header delivery-analytics-header">
            <div>
              <h2 className="section-card-title">Financial Breakdown</h2>
              <p className="section-card-subtitle">
                Trip revenue, expenses, and net profit
              </p>
            </div>
          </div>
          <DeliveryFinancialBreakdown trip={delivery} />
        </section>

        {/* 2. Vehicle & Trip Specifications (Balanced Fixed-Height 2-Column Split Grid) */}
        <div className="delivery-detail-grid delivery-specs-grid">
          {/* Left Column: Truck Specifications */}
          <div className="delivery-detail-column">
            <section className="records-card delivery-section-card delivery-equal-card">
              <div className="section-card-header">
                <h2 className="section-card-title">Truck</h2>
              </div>
              <DeliveryTruckInfoSection
                plateNumber={delivery.plateNumber}
                truckType={delivery.truckType}
                truckTemperature={delivery.truckTemperature}
                truckOwnership={delivery.truckOwnership}
                rateBasis={delivery.rateBasis}
                truckHref={withReturnContext(
                  `/truck-profitability/${encodeURIComponent(delivery.plateNumber)}`,
                  `/deliveries/${encodeURIComponent(delivery.id)}${searchParams.toString() ? `?${searchParams.toString()}` : ""}`,
                  `Waybill #${delivery.waybillNumber}`,
                )}
              />
            </section>
          </div>

          {/* Right Column: Trip Information & Notes */}
          <div className="delivery-detail-column">
            <section className="records-card delivery-section-card delivery-equal-card">
              <div className="section-card-header">
                <h2 className="section-card-title">Trip Information</h2>
              </div>
              <div className="detail-meta-grid detail-meta-grid-2">
                <div className="detail-meta-item">
                  <span className="meta-label">Client</span>
                  <strong className="meta-value">{delivery.clientName}</strong>
                </div>
                <div className="detail-meta-item">
                  <span className="meta-label">Date</span>
                  <strong className="meta-value">{delivery.deliveryDate}</strong>
                </div>
                <div className="detail-meta-item" style={{ gridColumn: "1 / -1" }}>
                  <span className="meta-label">Origin</span>
                  {(() => {
                    const normalized = delivery.origin?.trim().toLowerCase() ?? "";
                    const isMissing =
                      !normalized ||
                      normalized === "pending origin" ||
                      normalized === "default origin" ||
                      normalized === "no record";
                    return (
                      <strong
                        className="meta-value"
                        style={isMissing ? { color: "var(--color-text-muted)", fontWeight: 500 } : undefined}
                      >
                        {isMissing ? "No record" : delivery.origin}
                      </strong>
                    );
                  })()}
                </div>
                <div className="detail-meta-item">
                  <span className="meta-label">Distance</span>
                  <strong className="meta-value">{delivery.distanceKm} km</strong>
                </div>
                <div className="detail-meta-item">
                  <span className="meta-label">Fuel Rate</span>
                  <strong className="meta-value">
                    {formatPeso(delivery.fuelRate)} / L
                  </strong>
                </div>
              </div>

              {/* Embedded Trip Notes in empty space (Scrollable, never expands card) */}
              <div
                className="delivery-embedded-notes-wrapper"
                style={{
                  marginTop: "16px",
                  paddingTop: "12px",
                  borderTop: "1px solid var(--color-border-subtle, var(--line))",
                  display: "flex",
                  flexDirection: "column",
                  flex: 1,
                  minHeight: 0,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    marginBottom: "6px",
                  }}
                >
                  <span
                    className="meta-label"
                    style={{
                      fontSize: "11px",
                      textTransform: "uppercase",
                      letterSpacing: "0.04em",
                      fontWeight: 600,
                      color: "var(--color-text-muted)",
                    }}
                  >
                    Trip Notes &amp; Remarks
                  </span>
                </div>

                <div
                  className={`delivery-embedded-notes-scrollable ${canWrite && !isEditingNotes ? "is-clickable" : ""}`}
                  onClick={() => {
                    if (canWrite && !isEditingNotes) {
                      setNoteDraft(delivery.notes ?? "");
                      setIsEditingNotes(true);
                    }
                  }}
                  role={canWrite && !isEditingNotes ? "button" : undefined}
                  tabIndex={canWrite && !isEditingNotes ? 0 : undefined}
                  onKeyDown={(e) => {
                    if (canWrite && !isEditingNotes && (e.key === "Enter" || e.key === " ")) {
                      e.preventDefault();
                      setNoteDraft(delivery.notes ?? "");
                      setIsEditingNotes(true);
                    }
                  }}
                  title={canWrite && !isEditingNotes ? (delivery.notes ? "Click to edit notes" : "Click to add notes") : undefined}
                  style={{
                    height: "116px",
                    minHeight: "116px",
                    maxHeight: "116px",
                    overflowY: "auto",
                    borderRadius: "8px",
                    background: "var(--color-surface-subtle, rgba(0, 0, 0, 0.02))",
                    border: "1px solid var(--line, #e2e8f0)",
                    padding: "10px 12px",
                    fontSize: "13px",
                    lineHeight: "1.5",
                    cursor: canWrite && !isEditingNotes ? "pointer" : "default",
                    boxSizing: "border-box",
                  }}
                >
                  {isEditingNotes ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: "6px", height: "100%", boxSizing: "border-box" }}>
                      <textarea
                        ref={noteTextareaRef}
                        rows={2}
                        className="correction-reason-textarea"
                        style={{
                          width: "100%",
                          resize: "none",
                          fontSize: "12.5px",
                          lineHeight: "1.45",
                          padding: "6px 8px",
                          flex: 1,
                          minHeight: "54px",
                          boxSizing: "border-box",
                        }}
                        placeholder="Enter operational notes, special handling, or dispatch instructions for this delivery..."
                        value={noteDraft}
                        onChange={(e) => setNoteDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                            e.preventDefault();
                            void handleSaveNotes();
                          } else if (e.key === "Escape") {
                            e.preventDefault();
                            setIsEditingNotes(false);
                          }
                        }}
                      />
                      <div style={{ display: "flex", justifyContent: "flex-end", gap: "6px", flexShrink: 0 }}>
                        <button
                          type="button"
                          className="secondary-button"
                          disabled={savingNotes}
                          onClick={(e) => {
                            e.stopPropagation();
                            setIsEditingNotes(false);
                          }}
                          style={{ fontSize: "11px", padding: "2px 8px" }}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="primary-action-button"
                          disabled={savingNotes}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleSaveNotes();
                          }}
                          style={{ fontSize: "11px", padding: "2px 10px" }}
                        >
                          {savingNotes ? "Saving…" : "Save Note"}
                        </button>
                      </div>
                    </div>
                  ) : delivery.notes ? (
                    <div
                      style={{
                        color: "var(--color-text, #1e293b)",
                        whiteSpace: "pre-wrap",
                        wordBreak: "break-word",
                      }}
                    >
                      {delivery.notes}
                    </div>
                  ) : (
                    <div
                      style={{
                        color: "var(--color-text-muted, #64748b)",
                        fontStyle: "italic",
                        display: "flex",
                        alignItems: "center",
                        gap: "6px",
                      }}
                    >
                      {canWrite ? (
                        <>
                          <svg
                            width="13"
                            height="13"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            style={{ opacity: 0.7, flexShrink: 0 }}
                            aria-hidden="true"
                          >
                            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                          </svg>
                          <span>Click to add operational notes, special handling, or dispatch instructions…</span>
                        </>
                      ) : (
                        <span>No operational notes recorded for this delivery trip.</span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </section>
          </div>
        </div>

        {/* 3. Unified Drop-offs & Documents Card (Scalable Bottom Section) */}
        <section
          className="records-card delivery-section-card delivery-fulfillment-unified-card"
          aria-label="Drop-offs and POD Documents"
        >
          <div className="section-card-header delivery-fulfillment-header">
            <div>
              <h2 className="section-card-title">
                Drop-offs &amp; Documents
              </h2>
              <p className="section-card-subtitle">
                Stop sequence, entry fees, and proof of delivery records
              </p>
            </div>
            <div className="delivery-fulfillment-summary-meta">
              <span>
                <strong>{totalDropoffs}</strong> {totalDropoffs === 1 ? "drop-off" : "drop-offs"}
                {totalDropoffs !== delivery.dropoffs.length ? ` (${delivery.dropoffs.length} locations)` : ""}
              </span>
              <span className="delivery-fulfillment-meta-sep">·</span>
              <span className={delivery.dropoffs.every((s) => s.podSubmitted) ? "fulfillment-meta-pod-success" : "fulfillment-meta-pod-missing"}>
                {delivery.dropoffs.filter((s) => s.podSubmitted).length}/{delivery.dropoffs.length} POD attached
              </span>
            </div>
          </div>

          <div className="delivery-fulfillment-split-grid">
            {/* Left Pane: Drop-offs Sequence & POD */}
            <div className="delivery-fulfillment-pane is-dropoffs">
              <div className="delivery-fulfillment-pane-header">
                <div className="delivery-fulfillment-pane-titles">
                  <h3 className="delivery-fulfillment-pane-title">
                    Drop-offs &amp; POD{" "}
                    <span style={{ fontSize: "12px", fontWeight: 500, color: "var(--color-text-muted)" }}>
                      ({totalDropoffs})
                    </span>
                  </h3>
                  <span className="delivery-fulfillment-pane-hint">
                    Stop sequence, entry fees, and proof of delivery
                  </span>
                </div>
              </div>
              <div className="delivery-fulfillment-scroll">
                <DeliveryDropoffTimeline
                  dropoffs={delivery.dropoffs}
                  supportingDocuments={delivery.supportingDocuments}
                  activeStopId={activeStopId}
                  onHoverStop={setActiveStopId}
                  onSelectStop={(stop) => {
                    setActiveStopId(stop.id);
                  }}
                  onViewPod={handleViewPod}
                  onAttachPod={handleAttachPod}
                  canManage={canManageDocs}
                />
              </div>
            </div>

            {/* Right Pane: Supporting Documents */}
            <div className="delivery-fulfillment-pane is-documents">
              <DeliverySupportingDocumentsPane
                trip={delivery}
                canManage={canManageDocs}
                onTripChange={handleTripUpdated}
                activeStopId={activeStopId}
                onSelectStopId={setActiveStopId}
              />
            </div>
          </div>
        </section>
        </div>
      </div>

      {/* Audited Deletion Dialog */}
      <ConfirmDeliveryDeletionDialog
        delivery={deliveryToDelete}
        pending={isDeleting}
        error={deleteError}
        onCancel={() => setDeliveryToDelete(null)}
        onConfirm={handleConfirmDelete}
      />

      <ImageViewerModal
        isOpen={Boolean(viewingImage)}
        onClose={() => setViewingImage(null)}
        imageUrl={viewingImage?.url ?? ""}
        title={viewingImage?.title ?? ""}
        subtitle={viewingImage?.subtitle}
        filename={viewingImage?.filename}
        notes={viewingImage?.notes}
        onSaveNotes={
          viewingImage?.stopId
            ? (notes) => handleSavePodNotes(viewingImage.stopId!, notes)
            : undefined
        }
        canEditNotes={canWrite}
        notesPlaceholder="Add drop-off POD remarks (e.g. store manager received, stamp verified, condition good)..."
      />

      {/* Attention & Missing Items Dialog */}
      <DeliveryAttentionModal
        isOpen={isFlagsModalOpen}
        onClose={() => setIsFlagsModalOpen(false)}
        deliveryId={delivery.id}
        waybillNumber={delivery.waybillNumber}
        canManage={canWrite}
        currentUser={actor.username || actor.email || "Operations"}
      />
    </>
  );
}
