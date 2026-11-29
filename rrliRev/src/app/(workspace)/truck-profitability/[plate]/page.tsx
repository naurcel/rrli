"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";

import { useAuthenticatedActor } from "@/components/auth-context";
import {
  formatDateRange,
  GlobalDateRangePicker,
  parseDateValue,
  toDateKey,
  useGlobalDateRange,
} from "@/components/global-date-range-picker";
import { OperationalTopbar } from "@/components/operational-topbar";
import { RoundedSelect } from "@/components/rounded-select";
import { TablePagination } from "@/components/table-pagination";
import { SortableTableHeader, type TableSortDirection } from "@/components/sortable-table-header";
import { useSearchBuffer } from "@/components/search-buffer";
import {
  deleteTruckPhoto,
  fetchTruckPhoto,
  getTruckPhotoFromStorage,
  saveTruckPhotoFile,
  storageKey,
  TRUCK_PHOTO_EVENT,
  TruckPhoto,
} from "@/components/truck-photo";
import { useFleetTruckMeta } from "@/components/use-fleet-truck-meta";
import {
  getTripTotalDropoffs,
  isDeliveryFinanciallyComplete,
  isDeliveryIncomplete,
  summarizeTruckProfitability,
} from "@/features/deliveries/delivery-domain";
import type { DeliveryLedgerItem } from "@/features/deliveries/server/delivery-repository";
import {
  getTruckStorageCapability,
  getAllAvailableTruckTypes,
  saveCustomTruckType,
  type FleetTruck,
  type TruckStorageCapability,
} from "@/features/deliveries/truck-registry";
import {
  BROWSER_PREVIEW_TRUCKS_CHANGED,
  deleteBrowserPreviewTruck,
  readBrowserPreviewTrucks,
  updateBrowserPreviewTruck,
} from "@/features/deliveries/browser-preview-trucks";
import { usePersistedDeliveries } from "@/features/deliveries/use-persisted-deliveries";
import { canManageTrucks } from "@/lib/auth/rbac";
import { formatPercent, formatPeso } from "@/lib/format";
import {
  resolveReturnTarget,
  withReturnContext,
} from "@/lib/navigation/return-context";

export default function TruckProfilePage({
  params,
}: {
  params: Promise<{ plate: string }>;
}) {
  const router = useRouter();
  const actor = useAuthenticatedActor();
  const { plate } = use(params);
  let decodedPlate = plate;
  try {
    decodedPlate = decodeURIComponent(plate);
  } catch {
    // Keep malformed segments unchanged so they resolve to the unavailable state.
  }
  const normalizedPlate = decodedPlate.replace(/\+/g, " ").trim().replace(/\s+/g, " ").toUpperCase();
  const { range, setRange } = useGlobalDateRange();
  const { deliveries, loading, error } = usePersistedDeliveries(range);
  const [historySort, setHistorySort] = useState<{ key: string; direction: TableSortDirection }>({ key: "date", direction: "desc" });
  const [returnToParam, setReturnToParam] = useState<string | null>(null);
  const [returnLabelParam, setReturnLabelParam] = useState<string | null>(null);
  const [fromParam, setFromParam] = useState<string | null>(null);
  const isInitialParamsParsed = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined" || isInitialParamsParsed.current) return;
    isInitialParamsParsed.current = true;
    const params = new URLSearchParams(window.location.search);
    setReturnToParam(params.get("returnTo"));
    setReturnLabelParam(params.get("returnLabel"));
    setFromParam(params.get("from"));
    const sortParam = params.get("sort");
    if (sortParam) {
      const [key, direction] = sortParam.split(":");
      if (key) {
        setHistorySort({
          key,
          direction: direction === "asc" ? "asc" : "desc",
        });
      }
    }
    const pageParam = params.get("truckPage") || params.get("page");
    if (pageParam && Number(pageParam) > 1) {
      setHistoryPage(Number(pageParam));
    }
    const dateFromParam = params.get("dateFrom");
    const dateToParam = params.get("dateTo");
    if (dateFromParam || dateToParam) {
      setRange({
        startDate: dateFromParam ? parseDateValue(dateFromParam) : null,
        endDate: dateToParam ? parseDateValue(dateToParam) : null,
      });
    }
  }, [setRange]);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [localTrucks, setLocalTrucks] = useState<FleetTruck[]>([]);
  const canManage = canManageTrucks(actor);
  const canDeleteTruck = Boolean(
    actor.isSuperadmin || actor.role === "admin" || actor.roles?.includes("admin"),
  );
  const [isActionMenuOpen, setIsActionMenuOpen] = useState(false);
  const [openRowActionTripId, setOpenRowActionTripId] = useState<string | null>(null);
  const [rowActionOpensAbove, setRowActionOpensAbove] = useState(false);

  useEffect(() => {
    if (!isActionMenuOpen && !openRowActionTripId) return;
    function handleGlobalClick(e: MouseEvent) {
      const target = e.target as HTMLElement;
      if (!target.closest(".table-row-actions")) {
        setIsActionMenuOpen(false);
        setOpenRowActionTripId(null);
      }
    }
    function handleGlobalKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setIsActionMenuOpen(false);
        setOpenRowActionTripId(null);
      }
    }
    document.addEventListener("click", handleGlobalClick);
    document.addEventListener("keydown", handleGlobalKeyDown);
    return () => {
      document.removeEventListener("click", handleGlobalClick);
      document.removeEventListener("keydown", handleGlobalKeyDown);
    };
  }, [isActionMenuOpen, openRowActionTripId]);

  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editPlateNumber, setEditPlateNumber] = useState("");
  const [editTruckType, setEditTruckType] = useState<FleetTruck["truckType"]>("6-Wheeler");
  const [editStorageCapability, setEditStorageCapability] = useState<TruckStorageCapability>("Freezer");
  const [editOwnershipType, setEditOwnershipType] = useState<FleetTruck["ownershipType"]>("Owned");
  const [editProvider, setEditProvider] = useState("");
  const [editContactPerson, setEditContactPerson] = useState("");
  const [editTruckPhotoFile, setEditTruckPhotoFile] = useState<File | null>(null);
  const [editTruckPhotoPreview, setEditTruckPhotoPreview] = useState<string | null>(null);
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  useEffect(() => {
    const syncLocal = () => setLocalTrucks(readBrowserPreviewTrucks());
    syncLocal();
    window.addEventListener(BROWSER_PREVIEW_TRUCKS_CHANGED, syncLocal);
    window.addEventListener("storage", syncLocal);
    return () => {
      window.removeEventListener(BROWSER_PREVIEW_TRUCKS_CHANGED, syncLocal);
      window.removeEventListener("storage", syncLocal);
    };
  }, []);

  const truckTrips = useMemo(
    () =>
      deliveries.filter(
        (trip) =>
          trip.plateNumber.trim().replace(/\s+/g, " ").toUpperCase() === normalizedPlate ||
          trip.plateNumber.replace(/\s+/g, "").toUpperCase() === normalizedPlate.replace(/\s+/g, ""),
      ),
    [deliveries, normalizedPlate],
  );

  const totalDropoffsCount = useMemo(
    () => truckTrips.reduce((sum, trip) => sum + getTripTotalDropoffs(trip.dropoffs), 0),
    [truckTrips],
  );

  const finalizedTripsCount = useMemo(
    () => truckTrips.filter(isDeliveryFinanciallyComplete).length,
    [truckTrips],
  );

  const pendingRevenue = useMemo(
    () =>
      truckTrips
        .filter((t) => !isDeliveryFinanciallyComplete(t))
        .reduce((sum, trip) => sum + (trip.deliveryRate ?? 0), 0),
    [truckTrips],
  );

  const truck = useMemo(
    () =>
      summarizeTruckProfitability(deliveries).find(
        (summary) =>
          summary.plateNumber.trim().replace(/\s+/g, " ").toUpperCase() === normalizedPlate ||
          summary.plateNumber.replace(/\s+/g, "").toUpperCase() === normalizedPlate.replace(/\s+/g, ""),
      ) ?? null,
    [deliveries, normalizedPlate],
  );

  const liveTruckMeta = useFleetTruckMeta(normalizedPlate);

  const registeredTruck = useMemo(() => {
    const localMatch = localTrucks.find(
      (candidate) => candidate.plateNumber.toUpperCase() === normalizedPlate,
    );
    return localMatch ?? liveTruckMeta ?? null;
  }, [normalizedPlate, localTrucks, liveTruckMeta]);

  const activeTruck = useMemo(() => {
    if (truck) {
      return {
        ...truck,
        truckType: registeredTruck?.truckType ?? truck.truckType,
        completedTrips: Math.max(truck.completedTrips, truckTrips.length),
        totalStoresServed: Math.max(truck.totalStoresServed, totalDropoffsCount),
      };
    }
    if (truckTrips.length > 0) {
      const finalized = truckTrips.filter(isDeliveryFinanciallyComplete);
      const totalEarnings = finalized.reduce((sum, trip) => sum + (trip.deliveryRate ?? 0), 0);
      const totalExpenses = finalized.reduce((sum, trip) => sum + (trip.totalExpenses ?? 0), 0);
      const netProfit = totalEarnings - totalExpenses;
      const totalDistance = truckTrips.reduce((sum, trip) => sum + (trip.distanceKm ?? 0), 0);
      return {
        plateNumber: normalizedPlate,
        truckType: truckTrips[0]?.truckType ?? registeredTruck?.truckType ?? "6-Wheeler",
        completedTrips: truckTrips.length,
        totalEarnings,
        totalExpenses,
        netProfit,
        marginPercent: totalEarnings > 0 ? (netProfit / totalEarnings) * 100 : null,
        totalStoresServed: totalDropoffsCount,
        totalDistanceKm: totalDistance,
      };
    }
    return registeredTruck ? {
      plateNumber: registeredTruck.plateNumber,
      truckType: registeredTruck.truckType,
      completedTrips: 0,
      totalEarnings: 0,
      totalExpenses: 0,
      netProfit: 0,
      marginPercent: null,
      totalStoresServed: 0,
      totalDistanceKm: 0,
    } : null;
  }, [truck, truckTrips, totalDropoffsCount, normalizedPlate, registeredTruck]);

  const {
    value: historySearch,
    setValue: setHistorySearch,
    bufferedQuery: debouncedHistorySearch,
    isBuffering: isHistorySearchBuffering,
    clear: clearHistorySearch,
  } = useSearchBuffer({ delay: 500 });

  const filteredTruckTrips = useMemo(() => {
    const q = debouncedHistorySearch.trim().toLowerCase();
    if (!q) return truckTrips;
    return truckTrips.filter((t) =>
      t.waybillNumber.toLowerCase().includes(q) ||
      t.clientName.toLowerCase().includes(q) ||
      (t.driverName && t.driverName.toLowerCase().includes(q)) ||
      t.deliveryDate.toLowerCase().includes(q) ||
      t.dropoffs.some((d) => d.storeName.toLowerCase().includes(q))
    );
  }, [truckTrips, debouncedHistorySearch]);

  const sortedTruckTrips = useMemo(() => {
    const multiplier = historySort.direction === "asc" ? 1 : -1;
    return [...filteredTruckTrips].sort((left, right) => {
      const values: Record<string, [string | number, string | number]> = {
        waybill: [left.waybillNumber, right.waybillNumber],
        date: [left.deliveryDate, right.deliveryDate],
        client: [left.clientName, right.clientName],
        dropoffs: [getTripTotalDropoffs(left.dropoffs), getTripTotalDropoffs(right.dropoffs)],
        distance: [left.distanceKm, right.distanceKm],
        revenue: [left.deliveryRate ?? Number.NEGATIVE_INFINITY, right.deliveryRate ?? Number.NEGATIVE_INFINITY],
        expenses: [left.totalExpenses ?? Number.NEGATIVE_INFINITY, right.totalExpenses ?? Number.NEGATIVE_INFINITY],
        netIncome: [left.netIncome ?? Number.NEGATIVE_INFINITY, right.netIncome ?? Number.NEGATIVE_INFINITY],
      };
      const [leftValue, rightValue] = values[historySort.key] ?? values.date;
      const compared = typeof leftValue === "number" && typeof rightValue === "number"
        ? leftValue - rightValue
        : String(leftValue).localeCompare(String(rightValue));
      return compared * multiplier || left.id.localeCompare(right.id);
    });
  }, [historySort, filteredTruckTrips]);

  const [historyPage, setHistoryPage] = useState(1);
  const HISTORY_PAGE_SIZE = 10;
  const historyPageCount = Math.max(1, Math.ceil(sortedTruckTrips.length / HISTORY_PAGE_SIZE));

  const isMountedRef = useRef(false);
  useEffect(() => {
    if (!isMountedRef.current) {
      isMountedRef.current = true;
      return;
    }
    setHistoryPage(1);
  }, [range, historySort, normalizedPlate, debouncedHistorySearch]);

  const { href: backHref, label: backLabel } = useMemo(() => {
    const dateParams = new URLSearchParams();
    if (range.startDate) dateParams.set("dateFrom", toDateKey(range.startDate));
    if (range.endDate) dateParams.set("dateTo", toDateKey(range.endDate));
    const dateQs = dateParams.toString();

    const fallbackHref =
      fromParam === "dashboard"
        ? `/dashboard${dateQs ? `?${dateQs}` : ""}`
        : `/truck-profitability${dateQs ? `?${dateQs}` : ""}`;
    const fallbackLabel =
      fromParam === "dashboard" ? "Back to Dashboard" : "Back to Trucks";

    return resolveReturnTarget({
      returnTo: returnToParam,
      returnLabel: returnLabelParam,
      fallbackHref,
      fallbackLabel,
    });
  }, [fromParam, range.endDate, range.startDate, returnLabelParam, returnToParam]);

  function buildCurrentTruckUrl(): string {
    const params = new URLSearchParams();
    params.set("sort", `${historySort.key}:${historySort.direction}`);
    if (historyPage > 1) params.set("truckPage", String(historyPage));
    if (range.startDate) params.set("dateFrom", toDateKey(range.startDate));
    if (range.endDate) params.set("dateTo", toDateKey(range.endDate));
    if (returnToParam) params.set("returnTo", returnToParam);
    if (returnLabelParam) params.set("returnLabel", returnLabelParam);
    if (fromParam) params.set("from", fromParam);
    const qs = params.toString();
    return `/truck-profitability/${encodeURIComponent(normalizedPlate)}${qs ? `?${qs}` : ""}`;
  }

  function navigateToDelivery(trip: DeliveryLedgerItem) {
    const params = new URLSearchParams();
    params.set("from", "truck");
    params.set("truck", normalizedPlate);
    params.set("sort", `${historySort.key}:${historySort.direction}`);
    if (historyPage > 1) params.set("truckPage", String(historyPage));
    if (range.startDate) params.set("dateFrom", toDateKey(range.startDate));
    if (range.endDate) params.set("dateTo", toDateKey(range.endDate));
    params.set("returnTo", buildCurrentTruckUrl());
    params.set("returnLabel", normalizedPlate);
    router.push(`/deliveries/${encodeURIComponent(trip.id)}?${params.toString()}`);
  }

  const paginatedTruckTrips = useMemo(() => {
    const start = (historyPage - 1) * HISTORY_PAGE_SIZE;
    return sortedTruckTrips.slice(start, start + HISTORY_PAGE_SIZE);
  }, [sortedTruckTrips, historyPage]);

  function openEditModal() {
    if (!activeTruck) return;
    setEditError(null);
    const resolvedCapability = getTruckStorageCapability(
      activeTruck.plateNumber,
      registeredTruck?.storageCapability,
    );
    const resolvedOwnership = registeredTruck?.ownershipType ?? "Owned";
    setEditPlateNumber(activeTruck.plateNumber);
    setEditTruckType(activeTruck.truckType);
    setEditStorageCapability(resolvedCapability);
    setEditOwnershipType(resolvedOwnership);
    setEditProvider(registeredTruck?.provider ?? "");
    setEditContactPerson(registeredTruck?.contactPerson ?? "");
    setEditTruckPhotoFile(null);
    setEditTruckPhotoPreview(getTruckPhotoFromStorage(activeTruck.plateNumber));
    void fetchTruckPhoto(activeTruck.plateNumber).then((remoteUrl) => {
      if (remoteUrl) setEditTruckPhotoPreview(remoteUrl);
    });
    setIsEditModalOpen(true);
  }

  async function handleUpdateTruck(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeTruck) return;
    setEditError(null);

    const nextPlate = editPlateNumber.trim().toUpperCase();
    if (!nextPlate) {
      setEditError("Plate number is required.");
      return;
    }
    if (editOwnershipType === "Subcontracted" && !editProvider.trim()) {
      setEditError("Trucker is required for subcontracted trucks.");
      return;
    }

    setEditSubmitting(true);
    try {
      const browserLocal = readBrowserPreviewTrucks().some(
        (t) => t.plateNumber.toUpperCase() === activeTruck.plateNumber.toUpperCase(),
      );
      const response = await fetch("/api/trucks", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          originalPlateNumber: activeTruck.plateNumber,
          plateNumber: nextPlate,
          truckType: editTruckType,
          storageCapability: editStorageCapability,
          ownershipType: editOwnershipType,
          provider: editOwnershipType === "Subcontracted" ? editProvider.trim() : null,
          contactPerson: editOwnershipType === "Subcontracted" ? (editContactPerson.trim() || null) : null,
          browserLocal,
        }),
      });

      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        message?: string;
        truck?: FleetTruck;
      } | null;

      if (!response.ok || !payload?.ok || !payload.truck) {
        setEditError(payload?.message ?? "Unable to update truck. Please verify input.");
        return;
      }

      const updatedTruck: FleetTruck = {
        ...payload.truck,
        storageCapability: editStorageCapability,
      };

      updateBrowserPreviewTruck(activeTruck.plateNumber, updatedTruck);

      const oldKey = storageKey(activeTruck.plateNumber);
      const newKey = storageKey(updatedTruck.plateNumber);
      if (!editTruckPhotoPreview && !editTruckPhotoFile && typeof window !== "undefined") {
        window.localStorage.removeItem(oldKey);
        window.localStorage.removeItem(newKey);
        await deleteTruckPhoto(activeTruck.plateNumber);
      } else if (oldKey !== newKey && !editTruckPhotoFile && typeof window !== "undefined") {
        const existingPhoto = window.localStorage.getItem(oldKey);
        if (existingPhoto) {
          window.localStorage.setItem(newKey, existingPhoto);
          window.dispatchEvent(new Event(TRUCK_PHOTO_EVENT));
        }
      }
      if (editTruckPhotoFile) {
        await saveTruckPhotoFile(updatedTruck.plateNumber, editTruckPhotoFile);
      }

      setLocalTrucks(readBrowserPreviewTrucks());
      setIsEditModalOpen(false);

      if (updatedTruck.ownershipType === "Subcontracted") {
        router.push(backHref);
      } else if (updatedTruck.plateNumber.toUpperCase() !== activeTruck.plateNumber.toUpperCase()) {
        const qs = typeof window !== "undefined" ? window.location.search : "";
        router.push(`/truck-profitability/${encodeURIComponent(updatedTruck.plateNumber)}${qs}`);
      }
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "Failed to update truck.");
    } finally {
      setEditSubmitting(false);
    }
  }

  async function handleDeleteTruck() {
    if (!activeTruck) return;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      const browserLocal = readBrowserPreviewTrucks().some(
        (truck) => truck.plateNumber.toUpperCase() === activeTruck.plateNumber.toUpperCase(),
      );
      const deleteParams = new URLSearchParams({
        plateNumber: activeTruck.plateNumber,
        ...(browserLocal ? { browserLocal: "true" } : {}),
      });
      const response = await fetch(`/api/trucks?${deleteParams.toString()}`, {
        method: "DELETE",
        headers: {
          "x-actor-role": actor.role,
          "x-actor-username": actor.username,
        },
      });
      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        message?: string;
      } | null;

      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.message || "Failed to delete truck.");
      }

      deleteBrowserPreviewTruck(activeTruck.plateNumber);
      router.push(backHref);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Failed to delete truck.");
      setIsDeleting(false);
    }
  }

  useEffect(() => {
    if (!isActionMenuOpen) return;
    function handleClickOutside(e: MouseEvent) {
      const target = e.target as HTMLElement;
      if (!target.closest(".table-row-actions")) {
        setIsActionMenuOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setIsActionMenuOpen(false);
      }
    }
    document.addEventListener("click", handleClickOutside);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("click", handleClickOutside);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isActionMenuOpen]);

  const hasActiveModal = Boolean(isEditModalOpen || isDeleteModalOpen);

  useEffect(() => {
    if (!hasActiveModal) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (isEditModalOpen && !editSubmitting) setIsEditModalOpen(false);
        if (isDeleteModalOpen && !isDeleting) setIsDeleteModalOpen(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [hasActiveModal, isEditModalOpen, editSubmitting, isDeleteModalOpen, isDeleting]);

  useEffect(() => {
    if (!hasActiveModal) return;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, [hasActiveModal]);

  return (
    <>
      <OperationalTopbar contextLabel={`Truck ${normalizedPlate}`} />

      <div className="content-wrap fleet-detail-page truck-profile-page">
        <Link className="back-link" href={backHref}>
          ← {backLabel}
        </Link>

        {loading ? (
          <section className="notice" role="status">
            <span className="notice-icon" aria-hidden="true">i</span>
            <div><strong>Loading truck profile:</strong><span>Calculating this truck&apos;s delivery performance.</span></div>
          </section>
        ) : error ? (
          <section className="notice" role="alert">
            <span className="notice-icon" aria-hidden="true">!</span>
            <div><strong>Truck profile unavailable:</strong><span>{error}</span></div>
          </section>
        ) : !activeTruck ? (
          <section className="fallback-panel truck-profile-unavailable">
            <h1>Truck profile unavailable</h1>
            <p>No fleet record or completed deliveries for {normalizedPlate} were found.</p>
            <Link className="fallback-link" href={backHref}>{backLabel}</Link>
          </section>
        ) : (
          <>
            <header className="page-intro truck-profile-page-intro" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
              <div>
                <h1>{activeTruck.plateNumber}</h1>
                <div className="truck-profile-subtitle-wrap">
                  <span className="truck-spec-text" style={{ fontSize: "13px" }}>
                    {activeTruck.truckType} · {getTruckStorageCapability(activeTruck.plateNumber, registeredTruck?.storageCapability)}
                  </span>
                  <span className="truck-profile-date-range" style={{ color: "var(--color-text-muted)", fontSize: "13px" }}>
                    · {formatDateRange(range)}
                  </span>
                </div>
              </div>

              {canManage && (
                <div className="table-row-actions" style={{ position: "relative", display: "inline-block" }}>
                  <button
                    type="button"
                    className="row-action-more-btn"
                    aria-label={`More actions for ${activeTruck.plateNumber}`}
                    title="More actions"
                    aria-haspopup="menu"
                    aria-expanded={isActionMenuOpen}
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsActionMenuOpen((curr) => !curr);
                    }}
                  >
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                      <circle cx="8" cy="3" r="1.5" />
                      <circle cx="8" cy="8" r="1.5" />
                      <circle cx="8" cy="13" r="1.5" />
                    </svg>
                  </button>

                  {isActionMenuOpen && (
                    <div
                      className="row-action-menu"
                      role="menu"
                      aria-label={`Actions for ${activeTruck.plateNumber}`}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setIsActionMenuOpen(false);
                          openEditModal();
                        }}
                      >
                        Edit Truck
                      </button>
                      {canDeleteTruck && (
                        <>
                          <div className="row-action-menu-divider" role="separator" />
                          <button
                            type="button"
                            role="menuitem"
                            className="row-action-menu-danger"
                            onClick={() => {
                              setIsActionMenuOpen(false);
                              setIsDeleteModalOpen(true);
                            }}
                          >
                            Delete Truck
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </header>

            <section className="truck-profile-hero" aria-label="Truck profile overview">
              <article className="records-card truck-profile-visual">
                <TruckPhoto plateNumber={activeTruck.plateNumber} editable />
              </article>

              <div className="truck-performance-kpis" aria-label="Truck performance metrics">
                <article className="stat-card stat-card-revenue">
                  <span className="stat-label">REVENUE</span>
                  <strong>{formatPeso(activeTruck.totalEarnings)}</strong>
                  <span
                    className={`stat-meta ${finalizedTripsCount > 0 ? "positive" : ""}`}
                  >
                    {finalizedTripsCount > 0
                      ? `${finalizedTripsCount} completed ${finalizedTripsCount === 1 ? "trip" : "trips"} · ${activeTruck.totalStoresServed} drop-offs`
                      : `${activeTruck.completedTrips} trips recorded`}
                  </span>
                  {pendingRevenue > 0 ? (
                    <span
                      className="stat-meta"
                      title={`${formatPeso(pendingRevenue)} pending (unresolved expenses)`}
                      style={{ display: "block", fontSize: "11px", color: "var(--color-accent, #d97706)", marginTop: "2px", fontWeight: 500 }}
                    >
                      + {formatPeso(pendingRevenue)}
                    </span>
                  ) : null}
                </article>

                <article className="stat-card stat-card-expenses">
                  <span className="stat-label">EXPENSES</span>
                  <strong>{formatPeso(activeTruck.totalExpenses)}</strong>
                  <span className="stat-meta">
                    {activeTruck.totalExpenses > 0
                      ? `${formatPeso(activeTruck.totalExpenses)} vehicle operational costs`
                      : "No expenses in this range"}
                  </span>
                </article>

                <article className="stat-card stat-card-profit">
                  <span className="stat-label">NET PROFIT</span>
                  <strong className={activeTruck.netProfit >= 0 ? undefined : "warning"}>
                    {formatPeso(activeTruck.netProfit)}
                  </strong>
                  <span
                    className={`stat-meta ${
                      activeTruck.netProfit >= 0 ? "positive" : "warning"
                    }`}
                  >
                    {activeTruck.totalEarnings > 0 && activeTruck.marginPercent !== null
                      ? `${formatPercent(activeTruck.marginPercent)} profit margin`
                      : activeTruck.netProfit < 0 && activeTruck.marginPercent !== null
                        ? `${formatPercent(activeTruck.marginPercent)} loss margin`
                        : "Net profit after all vehicle expenses"}
                  </span>
                </article>
              </div>
            </section>

            <section className="records-card truck-profile-deliveries" id="truck-delivery-history" aria-label="Truck delivery history">
              <div className="records-heading" style={{ gap: "16px", flexWrap: "wrap", justifyContent: "flex-start" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "12px", flex: 1, minWidth: "240px", flexWrap: "wrap" }}>
                  <h2>Delivery History</h2>
                  <label className={`search-box${isHistorySearchBuffering ? " is-buffering" : ""}`} style={{ maxWidth: "320px", flex: 1, minWidth: "210px" }}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="11" cy="11" r="8" />
                      <line x1="21" y1="21" x2="16.65" y2="16.65" />
                    </svg>
                    <input
                      type="search"
                      placeholder="Search waybill, client, drop-off store..."
                      value={historySearch}
                      onChange={(e) => setHistorySearch(e.target.value)}
                      aria-label="Search truck delivery history"
                    />
                    {historySearch ? (
                      <button
                        type="button"
                        className="search-clear-btn"
                        onClick={clearHistorySearch}
                        aria-label="Clear search"
                      >
                        ×
                      </button>
                    ) : null}
                  </label>
                  <div style={{ display: "flex", alignItems: "center" }}>
                    <GlobalDateRangePicker />
                  </div>
                </div>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <SortableTableHeader label="Waybill" sortKey="waybill" activeSortKey={historySort.key} direction={historySort.direction} onSort={(key, direction) => setHistorySort({ key, direction })} />
                      <SortableTableHeader label="Date" sortKey="date" activeSortKey={historySort.key} direction={historySort.direction} defaultDirection="desc" onSort={(key, direction) => setHistorySort({ key, direction })} />
                      <SortableTableHeader label="Client" sortKey="client" activeSortKey={historySort.key} direction={historySort.direction} onSort={(key, direction) => setHistorySort({ key, direction })} />
                      <SortableTableHeader label="Drop-offs" sortKey="dropoffs" activeSortKey={historySort.key} direction={historySort.direction} defaultDirection="desc" onSort={(key, direction) => setHistorySort({ key, direction })} />
                      <SortableTableHeader label="Distance" sortKey="distance" activeSortKey={historySort.key} direction={historySort.direction} defaultDirection="desc" onSort={(key, direction) => setHistorySort({ key, direction })} />
                      <SortableTableHeader label="Revenue" sortKey="revenue" activeSortKey={historySort.key} direction={historySort.direction} defaultDirection="desc" onSort={(key, direction) => setHistorySort({ key, direction })} />
                      <SortableTableHeader label="Expenses" sortKey="expenses" activeSortKey={historySort.key} direction={historySort.direction} defaultDirection="desc" onSort={(key, direction) => setHistorySort({ key, direction })} />
                      <SortableTableHeader label="Net Profit" sortKey="netIncome" activeSortKey={historySort.key} direction={historySort.direction} defaultDirection="desc" onSort={(key, direction) => setHistorySort({ key, direction })} />
                      <th style={{ width: "40px", textAlign: "center" }}><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedTruckTrips.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="table-empty-cell">
                          <div className="empty-state minimal">
                            <strong className="empty-state-title">
                              {debouncedHistorySearch.trim()
                                ? `No deliveries match "${historySearch.trim()}"`
                                : "No completed deliveries in this range"}
                            </strong>
                            <span className="empty-state-desc">
                              {debouncedHistorySearch.trim()
                                ? `No trips for ${activeTruck.plateNumber} match this search. Try a different search term or clear the search input.`
                                : `No completed trips have been recorded for ${activeTruck.plateNumber} within the selected date range.`}
                            </span>
                          </div>
                        </td>
                      </tr>
                    ) : (
                      paginatedTruckTrips.map((trip, tripIndex) => {
                        const isIncomplete = isDeliveryIncomplete(trip);
                        const isFinanciallyIncomplete = !isDeliveryFinanciallyComplete(trip);
                        return (
                          <tr
                            key={trip.id}
                            className={`record-row ${isIncomplete ? "is-incomplete" : ""}`}
                            style={{ position: "relative", zIndex: openRowActionTripId === trip.id ? 150 : undefined }}
                            tabIndex={0}
                            onClick={() => navigateToDelivery(trip)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" || event.key === " ") {
                                event.preventDefault();
                                navigateToDelivery(trip);
                              }
                            }}
                            title={`View waybill ${trip.waybillNumber}`}
                          >
                            <td>
                              <strong className="record-link">#{trip.waybillNumber}</strong>
                            </td>
                            <td style={{ whiteSpace: "nowrap" }}>
                              <small>{trip.deliveryDate}</small>
                            </td>
                            <td>{trip.clientName}</td>
                            <td>
                              {getTripTotalDropoffs(trip.dropoffs)} drop-offs
                              {getTripTotalDropoffs(trip.dropoffs) !== (trip.dropoffs?.length ?? 0) ? (
                                <small style={{ display: "block", color: "var(--muted-foreground)" }}>
                                  ({trip.dropoffs?.length ?? 0} {trip.dropoffs?.length === 1 ? "location" : "locations"})
                                </small>
                              ) : null}
                            </td>
                            <td>{trip.distanceKm} km</td>
                            <td className="money">{formatPeso(trip.deliveryRate)}</td>
                            <td>
                              {isFinanciallyIncomplete || trip.totalExpenses == null ? (
                                <span
                                  className="profit-amount warning"
                                  title="Incomplete expenses"
                                >
                                  Incomplete
                                </span>
                              ) : (
                                formatPeso(trip.totalExpenses)
                              )}
                            </td>
                            <td className="money">
                              {isFinanciallyIncomplete || trip.netIncome == null ? (
                                <span
                                  className="profit-amount warning"
                                  title="Pending expenses"
                                >
                                  Incomplete
                                </span>
                              ) : (
                                formatPeso(trip.netIncome)
                              )}
                            </td>
                            <td style={{ textAlign: "center" }} onClick={(e) => e.stopPropagation()}>
                              <div className="table-row-actions" style={{ position: "relative", display: "inline-block" }}>
                                <button
                                  type="button"
                                  className="row-action-more-btn"
                                  aria-label={`Actions for waybill ${trip.waybillNumber}`}
                                  title="More actions"
                                  aria-haspopup="menu"
                                  aria-expanded={openRowActionTripId === trip.id}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const rect = e.currentTarget.getBoundingClientRect();
                                    const spaceBelow = window.innerHeight - rect.bottom;
                                    const isNearBottom = spaceBelow < 220 || tripIndex >= paginatedTruckTrips.length - 2;
                                    setRowActionOpensAbove(isNearBottom);
                                    setOpenRowActionTripId((curr) => (curr === trip.id ? null : trip.id));
                                  }}
                                >
                                  <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                                    <circle cx="8" cy="3" r="1.5" />
                                    <circle cx="8" cy="8" r="1.5" />
                                    <circle cx="8" cy="13" r="1.5" />
                                  </svg>
                                </button>

                                {openRowActionTripId === trip.id && (
                                  <div
                                    className={`row-action-menu${rowActionOpensAbove ? " opens-above" : ""}`}
                                    role="menu"
                                    aria-label={`Actions for waybill ${trip.waybillNumber}`}
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        setOpenRowActionTripId(null);
                                        navigateToDelivery(trip);
                                      }}
                                    >
                                      View Details
                                    </button>
                                    {canManage && (
                                      <button
                                        type="button"
                                        role="menuitem"
                                        onClick={() => {
                                          setOpenRowActionTripId(null);
                                          router.push(
                                            withReturnContext(
                                              `/deliveries/${encodeURIComponent(trip.id)}/edit`,
                                              buildCurrentTruckUrl(),
                                              normalizedPlate,
                                            ),
                                          );
                                        }}
                                      >
                                        Edit Delivery
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      }))}
                    </tbody>
                  </table>
                </div>
              {sortedTruckTrips.length > 0 ? (
                <TablePagination
                  page={historyPage}
                  pageCount={historyPageCount}
                  totalItems={sortedTruckTrips.length}
                  pageSize={HISTORY_PAGE_SIZE}
                  onPageChange={setHistoryPage}
                  itemLabel="deliveries"
                  itemCountInPage={paginatedTruckTrips.length}
                />
              ) : null}
            </section>
          </>
        )}
      </div>

      {isDeleteModalOpen && activeTruck && typeof document !== "undefined"
        ? createPortal(
            <div
              className="routex-dialog-layer"
              role="dialog"
              aria-modal="true"
              aria-labelledby="delete-truck-dialog-title"
              style={{ zIndex: 1000 }}
            >
              <div className="routex-dialog-backdrop" onClick={() => !isDeleting && setIsDeleteModalOpen(false)} />
              <div className="routex-dialog" style={{ maxWidth: "460px" }}>
                <header className="routex-dialog-header" style={{ flexShrink: 0 }}>
                  <div>
                    <h2 id="delete-truck-dialog-title" style={{ fontSize: "17px", color: "var(--color-danger, #dc2626)" }}>
                      Confirm Truck Deletion
                    </h2>
                    <p style={{ margin: "2px 0 0", fontSize: "11px" }}>
                      Action is audited and logged.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="routex-dialog-close"
                    aria-label="Close confirmation dialog"
                    title="Close (Esc)"
                    disabled={isDeleting}
                    onClick={() => setIsDeleteModalOpen(false)}
                  >
                    ×
                  </button>
                </header>

                <div className="routex-dialog-body" style={{ padding: "18px 22px", display: "flex", flexDirection: "column", gap: "14px" }}>
                  {deleteError && (
                    <div className="notice" role="alert" style={{ marginBottom: "0" }}>
                      <span className="notice-icon" aria-hidden="true">!</span>
                      <div>
                        <strong>Error:</strong>
                        <span>{deleteError}</span>
                      </div>
                    </div>
                  )}

                  <p style={{ margin: 0, fontSize: "13px", lineHeight: 1.5, color: "var(--color-text-primary)" }}>
                    Are you sure you want to delete truck <strong>{activeTruck.plateNumber}</strong> ({activeTruck.truckType}) from the fleet registry?
                  </p>

                  <div
                    style={{
                      padding: "12px 14px",
                      borderRadius: "8px",
                      background: "var(--color-surface-subtle)",
                      border: "1px solid var(--color-border)",
                      fontSize: "12px",
                      display: "flex",
                      flexDirection: "column",
                      gap: "6px",
                    }}
                  >
                    <div>
                      <span style={{ color: "var(--color-text-muted)" }}>Plate Number: </span>
                      <strong>{activeTruck.plateNumber}</strong>
                    </div>
                    <div>
                      <span style={{ color: "var(--color-text-muted)" }}>Vehicle Type: </span>
                      <span>{activeTruck.truckType}</span>
                    </div>
                    <div>
                      <span style={{ color: "var(--color-text-muted)" }}>Completed Deliveries: </span>
                      <span>{activeTruck.completedTrips}</span>
                    </div>
                  </div>

                  <div
                    style={{
                      padding: "8px 12px",
                      borderRadius: "6px",
                      background: "rgba(239, 68, 68, 0.08)",
                      border: "1px solid rgba(239, 68, 68, 0.2)",
                      color: "#dc2626",
                      fontSize: "11px",
                      lineHeight: 1.4,
                    }}
                  >
                    <strong>Warning:</strong> Deleting this vehicle removes it from active fleet selection and registers an admin audit entry.
                  </div>
                </div>

                <footer className="routex-dialog-footer">
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={isDeleting}
                    onClick={() => setIsDeleteModalOpen(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="danger-confirm-button"
                    disabled={isDeleting}
                    onClick={handleDeleteTruck}
                  >
                    {isDeleting ? "Deleting..." : "Delete Truck"}
                  </button>
                </footer>
              </div>
            </div>,
            document.body
          )
        : null}

      {isEditModalOpen && activeTruck && typeof document !== "undefined"
        ? createPortal(
            <div
              className="routex-dialog-layer"
              role="dialog"
              aria-modal="true"
              aria-labelledby="edit-truck-profile-dialog-title"
              style={{ zIndex: 1000 }}
            >
              <div
                className="routex-dialog-backdrop"
                onClick={() => !editSubmitting && setIsEditModalOpen(false)}
              />
              <div className="routex-dialog add-truck-dialog">
            <header className="routex-dialog-header">
              <div>
                <h2 id="edit-truck-profile-dialog-title">Edit Truck</h2>
              </div>
              <button
                type="button"
                className="routex-dialog-close"
                aria-label="Close dialog"
                title="Close (Esc)"
                disabled={editSubmitting}
                onClick={() => setIsEditModalOpen(false)}
              >
                ×
              </button>
            </header>

            <form onSubmit={handleUpdateTruck}>
              <div className="routex-dialog-body add-truck-dialog-body">
                {editError && (
                  <div className="notice" role="alert" style={{ marginBottom: "0" }}>
                    <span className="notice-icon" aria-hidden="true">!</span>
                    <div>
                      <strong>Validation Error:</strong>
                      <span>{editError}</span>
                    </div>
                  </div>
                )}

                {/* Full-width enlarged truck photo uploader at top */}
                <div className="truck-dialog-photo-upload-wrap">
                  <label
                    htmlFor="edit-profile-truck-photo"
                    className={`truck-dialog-photo-card ${editTruckPhotoPreview ? "has-photo" : "empty"}`}
                    title={editTruckPhotoPreview ? "Change photo" : "Select photo"}
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        document.getElementById("edit-profile-truck-photo")?.click();
                      }
                    }}
                  >
                    {editTruckPhotoPreview ? (
                      <>
                        <img src={editTruckPhotoPreview} alt="Selected truck preview" className="truck-dialog-photo-img" />
                        <span className="truck-dialog-photo-change-badge">
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                            <circle cx="12" cy="13" r="4" />
                          </svg>
                          Change Photo
                        </span>
                      </>
                    ) : (
                      <div className="truck-dialog-photo-empty-content">
                        <div className="truck-dialog-photo-icon-wrap">
                          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <rect x="1" y="3" width="15" height="13" rx="1.5" />
                            <polygon points="16 8 20 8 23 11 23 16 16 8" />
                            <circle cx="5.5" cy="18.5" r="2.5" />
                            <circle cx="18.5" cy="18.5" r="2.5" />
                          </svg>
                        </div>
                        <span className="truck-dialog-photo-label">Upload Truck Picture</span>
                        <span className="truck-dialog-photo-subtext">Optional · PNG, JPG up to 10MB</span>
                      </div>
                    )}
                  </label>

                  <input
                    id="edit-profile-truck-photo"
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    tabIndex={-1}
                    onChange={(event) => {
                      const file = event.target.files?.[0] ?? null;
                      if (!file) return;
                      if (!file.type.startsWith("image/") || file.size > 10 * 1024 * 1024) {
                        setEditError("Choose an image file smaller than 10 MB.");
                        event.target.value = "";
                        return;
                      }
                      setEditError(null);
                      setEditTruckPhotoFile(file);
                      const reader = new FileReader();
                      reader.onload = () => setEditTruckPhotoPreview(String(reader.result));
                      reader.readAsDataURL(file);
                    }}
                  />

                  {editTruckPhotoPreview && (
                    <button
                      type="button"
                      className="truck-dialog-photo-remove"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditTruckPhotoFile(null);
                        setEditTruckPhotoPreview(null);
                        const input = document.getElementById("edit-profile-truck-photo") as HTMLInputElement | null;
                        if (input) input.value = "";
                      }}
                      title="Remove photo"
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <line x1="18" y1="6" x2="6" y2="18"></line>
                        <line x1="6" y1="6" x2="18" y2="18"></line>
                      </svg>
                      Remove photo
                    </button>
                  )}
                </div>

                {/* Full-width enlarged truck photo uploader at top */}
                <div className="truck-dialog-photo-upload-wrap">
                  <label
                    htmlFor="edit-profile-truck-photo"
                    className={`truck-dialog-photo-card ${editTruckPhotoPreview ? "has-photo" : "empty"}`}
                    title={editTruckPhotoPreview ? "Change photo" : "Select photo"}
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        document.getElementById("edit-profile-truck-photo")?.click();
                      }
                    }}
                  >
                    {editTruckPhotoPreview ? (
                      <>
                        <img src={editTruckPhotoPreview} alt="Selected truck preview" className="truck-dialog-photo-img" />
                        <span className="truck-dialog-photo-change-badge">
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                            <circle cx="12" cy="13" r="4" />
                          </svg>
                          Change Photo
                        </span>
                      </>
                    ) : (
                      <div className="truck-dialog-photo-empty-content">
                        <div className="truck-dialog-photo-icon-wrap">
                          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <rect x="1" y="3" width="15" height="13" rx="1.5" />
                            <polygon points="16 8 20 8 23 11 23 16 16 16 8" />
                            <circle cx="5.5" cy="18.5" r="2.5" />
                            <circle cx="18.5" cy="18.5" r="2.5" />
                          </svg>
                        </div>
                        <span className="truck-dialog-photo-label">Upload Truck Picture</span>
                        <span className="truck-dialog-photo-subtext">Optional · PNG, JPG up to 10MB</span>
                      </div>
                    )}
                  </label>

                  <input
                    id="edit-profile-truck-photo"
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    tabIndex={-1}
                    onChange={(event) => {
                      const file = event.target.files?.[0] ?? null;
                      if (!file) return;
                      if (!file.type.startsWith("image/") || file.size > 10 * 1024 * 1024) {
                        setEditError("Choose an image file smaller than 10 MB.");
                        event.target.value = "";
                        return;
                      }
                      setEditError(null);
                      setEditTruckPhotoFile(file);
                      const reader = new FileReader();
                      reader.onload = () => setEditTruckPhotoPreview(String(reader.result));
                      reader.readAsDataURL(file);
                    }}
                  />

                  {editTruckPhotoPreview && (
                    <button
                      type="button"
                      className="truck-dialog-photo-remove"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditTruckPhotoFile(null);
                        setEditTruckPhotoPreview(null);
                        const input = document.getElementById("edit-profile-truck-photo") as HTMLInputElement | null;
                        if (input) input.value = "";
                      }}
                      title="Remove photo"
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <line x1="18" y1="6" x2="6" y2="18"></line>
                        <line x1="6" y1="6" x2="18" y2="18"></line>
                      </svg>
                      Remove photo
                    </button>
                  )}
                </div>

                <div className="routex-dialog-grid-2" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                  <div className="routex-dialog-field">
                    <label htmlFor="edit-profile-truck-plate" style={{ fontWeight: 600, fontSize: "12px" }}>
                      Plate Number *
                    </label>
                    <input
                      id="edit-profile-truck-plate"
                      type="text"
                      required
                      placeholder="e.g. NBE 4892"
                      value={editPlateNumber}
                      onChange={(e) => setEditPlateNumber(e.target.value.toUpperCase())}
                      style={{
                        minHeight: "38px",
                        height: "38px",
                        padding: "0 12px",
                        borderRadius: "9px",
                        border: "1px solid var(--color-border)",
                        background: "var(--glass-surface-strong)",
                        fontFamily: "var(--font-mono, monospace)",
                        fontWeight: 600,
                        letterSpacing: "0.5px",
                      }}
                    />
                  </div>

                  <div className="routex-dialog-field">
                    <label htmlFor="edit-profile-truck-ownership" style={{ fontWeight: 600, fontSize: "12px" }}>
                      Fleet Ownership *
                    </label>
                    <RoundedSelect
                      value={editOwnershipType}
                      options={[
                        { value: "Owned", label: "Owned" },
                        { value: "Subcontracted", label: "Subcontracted" },
                      ]}
                      onChange={(value) => setEditOwnershipType(value as FleetTruck["ownershipType"])}
                      ariaLabel="Select fleet ownership"
                    />
                  </div>
                </div>

                {/* Full-width enlarged truck photo uploader at top */}
                <div className="truck-dialog-photo-upload-wrap">
                  <label
                    htmlFor="edit-profile-truck-photo"
                    className={`truck-dialog-photo-card ${editTruckPhotoPreview ? "has-photo" : "empty"}`}
                    title={editTruckPhotoPreview ? "Change photo" : "Select photo"}
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        document.getElementById("edit-profile-truck-photo")?.click();
                      }
                    }}
                  >
                    {editTruckPhotoPreview ? (
                      <>
                        <img src={editTruckPhotoPreview} alt="Selected truck preview" className="truck-dialog-photo-img" />
                        <span className="truck-dialog-photo-change-badge">
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                            <circle cx="12" cy="13" r="4" />
                          </svg>
                          Change Photo
                        </span>
                      </>
                    ) : (
                      <div className="truck-dialog-photo-empty-content">
                        <div className="truck-dialog-photo-icon-wrap">
                          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <rect x="1" y="3" width="15" height="13" rx="1.5" />
                            <polygon points="16 8 20 8 23 11 23 16 16 16 8" />
                            <circle cx="5.5" cy="18.5" r="2.5" />
                            <circle cx="18.5" cy="18.5" r="2.5" />
                          </svg>
                        </div>
                        <span className="truck-dialog-photo-label">Upload Truck Picture</span>
                        <span className="truck-dialog-photo-subtext">Optional · PNG, JPG up to 10MB</span>
                      </div>
                    )}
                  </label>

                  <input
                    id="edit-profile-truck-photo"
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    tabIndex={-1}
                    onChange={(event) => {
                      const file = event.target.files?.[0] ?? null;
                      if (!file) return;
                      if (!file.type.startsWith("image/") || file.size > 10 * 1024 * 1024) {
                        setEditError("Choose an image file smaller than 10 MB.");
                        event.target.value = "";
                        return;
                      }
                      setEditError(null);
                      setEditTruckPhotoFile(file);
                      const reader = new FileReader();
                      reader.onload = () => setEditTruckPhotoPreview(String(reader.result));
                      reader.readAsDataURL(file);
                    }}
                  />

                  {editTruckPhotoPreview && (
                    <button
                      type="button"
                      className="truck-dialog-photo-remove"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditTruckPhotoFile(null);
                        setEditTruckPhotoPreview(null);
                        const input = document.getElementById("edit-profile-truck-photo") as HTMLInputElement | null;
                        if (input) input.value = "";
                      }}
                      title="Remove photo"
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <line x1="18" y1="6" x2="6" y2="18"></line>
                        <line x1="6" y1="6" x2="18" y2="18"></line>
                      </svg>
                      Remove photo
                    </button>
                  )}
                </div>

                <div className="routex-dialog-grid-2" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                  <div className="routex-dialog-field">
                    <label htmlFor="edit-profile-truck-type" style={{ fontWeight: 600, fontSize: "12px" }}>
                      Vehicle Size *
                    </label>
                    <RoundedSelect
                      value={editTruckType}
                      options={getAllAvailableTruckTypes([activeTruck]).map((s) => ({ value: s, label: s }))}
                      onChange={(value) => {
                        const trimmed = value ? value.trim() : "";
                        setEditTruckType(trimmed as FleetTruck["truckType"]);
                        if (trimmed) {
                          saveCustomTruckType(trimmed);
                        }
                      }}
                      ariaLabel="Select or type vehicle size"
                      searchable
                      allowCustomValue
                      searchPlaceholder="Type or select size..."
                      customValueLabel={(query) => (
                        <>
                          <span>Add </span>
                          <strong>{query}</strong>
                        </>
                      )}
                    />
                  </div>

                  <div className="routex-dialog-field">
                    <label htmlFor="edit-profile-truck-capability" style={{ fontWeight: 600, fontSize: "12px" }}>
                      Classification *
                    </label>
                    <RoundedSelect
                      value={editStorageCapability}
                      options={[
                        { value: "Freezer", label: "Freezer" },
                        { value: "Chilled", label: "Chilled" },
                        { value: "Dry", label: "Dry" },
                      ]}
                      onChange={(value) => setEditStorageCapability(value as TruckStorageCapability)}
                      ariaLabel="Select or type truck classification"
                      searchable
                      allowCustomValue
                      searchPlaceholder="Type or select classification..."
                    />
                  </div>
                </div>

                {editOwnershipType === "Subcontracted" && (
                  <div className="routex-dialog-grid-2" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                    <div className="routex-dialog-field">
                      <label htmlFor="edit-profile-truck-provider" style={{ fontWeight: 600, fontSize: "12px" }}>
                        Trucker *
                      </label>
                      <input
                        id="edit-profile-truck-provider"
                        type="text"
                        required
                        placeholder="e.g. Northline Hauling"
                        value={editProvider}
                        onChange={(e) => setEditProvider(e.target.value)}
                        style={{
                          minHeight: "38px",
                          height: "38px",
                          padding: "0 12px",
                          borderRadius: "9px",
                          border: "1px solid var(--color-border)",
                          background: "var(--glass-surface-strong)",
                        }}
                      />
                    </div>

                    <div className="routex-dialog-field">
                      <label htmlFor="edit-profile-truck-contact" style={{ fontWeight: 600, fontSize: "12px" }}>
                        Contact Person
                      </label>
                      <input
                        id="edit-profile-truck-contact"
                        type="text"
                        placeholder="e.g. Adrian Cruz"
                        value={editContactPerson}
                        onChange={(e) => setEditContactPerson(e.target.value)}
                        style={{
                          minHeight: "38px",
                          height: "38px",
                          padding: "0 12px",
                          borderRadius: "9px",
                          border: "1px solid var(--color-border)",
                          background: "var(--glass-surface-strong)",
                        }}
                      />
                    </div>
                  </div>
                )}


              </div>

              <footer className="routex-dialog-footer">
                <button
                  type="button"
                  className="secondary-button"
                  disabled={editSubmitting}
                  onClick={() => setIsEditModalOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="primary-action-button"
                  disabled={editSubmitting}
                >
                  {editSubmitting ? "Saving Changes..." : "Save Changes"}
                </button>
              </footer>
            </form>
          </div>
        </div>,
        document.body,
      ) : null}
    </>
  );
}
