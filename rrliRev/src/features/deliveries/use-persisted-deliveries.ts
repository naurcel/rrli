"use client";

import { useEffect, useState } from "react";

import {
  beginDateRangeLoad,
  endDateRangeLoad,
  type DateRange,
} from "@/components/global-date-range-picker";
import type { DeliveryLedgerItem } from "@/features/deliveries/server/delivery-repository";
import {
  BROWSER_PREVIEW_DELIVERIES_CHANGED,
  selectBrowserPreviewDeliveries,
} from "@/features/deliveries/browser-preview-deliveries";
import {
  readArchiveMachineSnapshot,
  ROUTEX_ARCHIVE_MACHINE_CHANGED,
} from "@/features/archive/archive-machine";

type DeliveryPagePayload = {
  ok?: boolean;
  message?: string;
  source?: string;
  items?: DeliveryLedgerItem[];
  pageCount?: number;
};

function toDateKey(value: Date): string {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}

async function fetchDeliveryPage(
  page: number,
  range: DateRange,
): Promise<DeliveryPagePayload> {
  const params = new URLSearchParams({
    page: String(page),
    pageSize: "1000",
    sort: "delivery_date",
    direction: "desc",
  });
  if (range.startDate) params.set("dateFrom", toDateKey(range.startDate));
  if (range.endDate) params.set("dateTo", toDateKey(range.endDate));

  const response = await fetch(`/api/deliveries?${params.toString()}`);
  const payload = (await response.json()) as DeliveryPagePayload;
  if (!response.ok || !payload.ok) {
    throw new Error(payload.message ?? "Unable to load completed deliveries.");
  }
  return payload;
}

const DELIVERIES_CACHE_TTL_MS = 10_000;
const deliveriesSwrCache = new Map<string, { items: readonly DeliveryLedgerItem[]; fetchedAt: number }>();
const inFlightDeliveriesRequests = new Map<string, Promise<readonly DeliveryLedgerItem[]>>();

export function invalidatePersistedDeliveriesCache(): void {
  deliveriesSwrCache.clear();
  inFlightDeliveriesRequests.clear();
}

export function usePersistedDeliveries(range: DateRange, options: { allPages?: boolean } = {}) {
  const startTime = range.startDate?.getTime() ?? null;
  const endTime = range.endDate?.getTime() ?? null;
  const cacheKey = `${startTime ?? "all"}:${endTime ?? "all"}:${options.allPages ?? true}`;

  const [deliveries, setDeliveries] = useState<readonly DeliveryLedgerItem[]>(
    () => deliveriesSwrCache.get(cacheKey)?.items ?? [],
  );
  const [loading, setLoading] = useState<boolean>(() => !deliveriesSwrCache.has(cacheKey));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const loadId = `usePersistedDeliveries:${cacheKey}:${Math.random().toString(36).slice(2)}`;
    const activeRange: DateRange = {
      startDate: startTime == null ? null : new Date(startTime),
      endDate: endTime == null ? null : new Date(endTime),
    };

    const cached = deliveriesSwrCache.get(cacheKey);
    if (cached) {
      setDeliveries(cached.items);
      setLoading(false);
      if (Date.now() - cached.fetchedAt < DELIVERIES_CACHE_TTL_MS) {
        return;
      }
    } else {
      setLoading(true);
    }
    setError(null);
    const load = async (forceRefresh = false) => {
      const archive = readArchiveMachineSnapshot();
      if (archive) {
        const archived = selectBrowserPreviewDeliveries({
          dateFrom: activeRange.startDate ? toDateKey(activeRange.startDate) : undefined,
          dateTo: activeRange.endDate ? toDateKey(activeRange.endDate) : undefined,
        });
        deliveriesSwrCache.set(cacheKey, { items: archived, fetchedAt: Date.now() });
        setDeliveries(archived);
        setLoading(false);
        return;
      }

      beginDateRangeLoad(loadId);
      // The in-flight request is shared by every hook instance with the same range, so it
      // must not be tied to one instance's AbortSignal: when that instance unmounted (or
      // React re-ran the effect), the others reused an aborted request and showed nothing.
      // Each instance just ignores the result once it is aborted.
      let requestPromise = !forceRefresh ? inFlightDeliveriesRequests.get(cacheKey) : undefined;
      if (!requestPromise) {
        requestPromise = fetchDeliveryPage(1, activeRange)
          .then(async (firstPage) => {
            const pageCount = firstPage.pageCount ?? 1;
            const remaining = options.allPages === false ? [] : await Promise.all(
              Array.from({ length: Math.max(0, pageCount - 1) }, (_, index) =>
                fetchDeliveryPage(index + 2, activeRange),
              ),
            );
            const persisted = [
              ...(firstPage.items ?? []),
              ...remaining.flatMap((page) => page.items ?? []),
            ];
            const local = selectBrowserPreviewDeliveries({
              dateFrom: activeRange.startDate ? toDateKey(activeRange.startDate) : undefined,
              dateTo: activeRange.endDate ? toDateKey(activeRange.endDate) : undefined,
            });
            const persistedIds = new Set(persisted.map((item) => item.id));
            const persistedWaybills = new Set(
              persisted.map((item) => item.waybillNumber.trim().toUpperCase()),
            );
            const nextDeliveries = [
              ...persisted,
              ...local.filter(
                (item) =>
                  !persistedIds.has(item.id) &&
                  !persistedWaybills.has(item.waybillNumber.trim().toUpperCase()),
              ),
            ];
            deliveriesSwrCache.set(cacheKey, { items: nextDeliveries, fetchedAt: Date.now() });
            return nextDeliveries;
          })
          .finally(() => {
            inFlightDeliveriesRequests.delete(cacheKey);
          });
        inFlightDeliveriesRequests.set(cacheKey, requestPromise);
      }

      return requestPromise
        .then((nextDeliveries) => {
          if (!controller.signal.aborted) {
            setDeliveries(nextDeliveries);
          }
        })
        .catch((requestError: unknown) => {
          if (controller.signal.aborted) return;
          // Gracefully fallback to browser preview mock deliveries if server or schema is unavailable
          const local = selectBrowserPreviewDeliveries({
            dateFrom: activeRange.startDate ? toDateKey(activeRange.startDate) : undefined,
            dateTo: activeRange.endDate ? toDateKey(activeRange.endDate) : undefined,
          });
          if (local.length > 0) {
            deliveriesSwrCache.set(cacheKey, { items: local, fetchedAt: Date.now() });
            setDeliveries(local);
            setError(null);
          } else if (!deliveriesSwrCache.has(cacheKey)) {
            setDeliveries([]);
            setError(
              requestError instanceof Error
                ? requestError.message
                : "Unable to load completed deliveries.",
            );
          }
        })
        .finally(() => {
          endDateRangeLoad(loadId);
          if (!controller.signal.aborted) {
            setLoading(false);
          }
        });
    };

    void load();
    const reload = () => {
      invalidatePersistedDeliveriesCache();
      if (!controller.signal.aborted) void load(true);
    };
    const onStorage = (event: StorageEvent) => {
      if (controller.signal.aborted) return;
      if (
        !event.key ||
        event.key === "routex.global-date-range.v3" ||
        event.key.startsWith("routex:delivery") ||
        event.key.includes("deliveries")
      ) {
        invalidatePersistedDeliveriesCache();
        void load(true);
      }
    };
    window.addEventListener(BROWSER_PREVIEW_DELIVERIES_CHANGED, reload);
    window.addEventListener(ROUTEX_ARCHIVE_MACHINE_CHANGED, reload);
    window.addEventListener("storage", onStorage);

    return () => {
      endDateRangeLoad(loadId);
      window.removeEventListener(BROWSER_PREVIEW_DELIVERIES_CHANGED, reload);
      window.removeEventListener(ROUTEX_ARCHIVE_MACHINE_CHANGED, reload);
      window.removeEventListener("storage", onStorage);
      controller.abort();
    };
  }, [cacheKey, endTime, options.allPages, startTime]);

  return { deliveries, loading, error } as const;
}
