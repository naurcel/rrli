/**
 * Uploads the files picked in a delivery form AFTER the delivery itself is saved.
 *
 * Forms keep chosen POD and supporting files in memory; the delivery save only
 * carries their names. Without this step the files were never stored, so a
 * Location could show a POD that had no file behind it (SRS v2.1 Clarification 5:
 * a POD counts only when it is actually uploaded).
 *
 * Files are matched to the saved Locations by the form's Location ID first and
 * by sequence second, because creating a delivery assigns new Location IDs.
 */
import type {
  DeliveryLedgerItem,
} from "./server/delivery-repository";
import {
  getSupportingDocName,
  type SupportingDocumentItem,
  type SupportingDocumentRecord,
} from "./delivery-domain";

export type PendingPodFile = {
  /** The Location's ID in the form (may not survive a create). */
  formDropoffId: string | null;
  /** 1-based position of the Location in the form. */
  sequence: number;
  file: File;
};

export type PendingSupportingFile = {
  file: File;
  /** Sequence of the Location the file is linked to, or null for the whole trip. */
  sequence: number | null;
  formDropoffId: string | null;
};

export type PendingFileUploadResult = {
  uploadedPods: number;
  uploadedSupporting: number;
  failures: string[];
  delivery: DeliveryLedgerItem | null;
};

async function fetchSavedDelivery(deliveryId: string): Promise<DeliveryLedgerItem | null> {
  try {
    const res = await fetch(`/api/deliveries?id=${encodeURIComponent(deliveryId)}`, { cache: "no-store" });
    const data = (await res.json().catch(() => null)) as { items?: DeliveryLedgerItem[]; deliveries?: DeliveryLedgerItem[] } | null;
    const list = data?.items ?? data?.deliveries ?? [];
    return list.find((item) => item.id === deliveryId) ?? list[0] ?? null;
  } catch {
    return null;
  }
}

function resolveSavedDropoff(
  delivery: DeliveryLedgerItem,
  formDropoffId: string | null,
  sequence: number | null,
) {
  if (formDropoffId) {
    const byId = delivery.dropoffs.find((stop) => stop.id === formDropoffId);
    if (byId) return byId;
  }
  if (sequence != null) {
    return delivery.dropoffs.find((stop) => stop.sequence === sequence) ?? delivery.dropoffs[sequence - 1] ?? null;
  }
  return null;
}

export async function uploadPendingDeliveryFiles(input: {
  deliveryId: string;
  podFiles: readonly PendingPodFile[];
  supportingFiles: readonly PendingSupportingFile[];
}): Promise<PendingFileUploadResult> {
  const failures: string[] = [];
  let uploadedPods = 0;
  let uploadedSupporting = 0;

  if (input.podFiles.length === 0 && input.supportingFiles.length === 0) {
    return { uploadedPods, uploadedSupporting, failures, delivery: null };
  }

  let delivery = await fetchSavedDelivery(input.deliveryId);
  if (!delivery) {
    return {
      uploadedPods,
      uploadedSupporting,
      failures: ["The saved delivery could not be reloaded, so its files were not uploaded. Attach them from the delivery page."],
      delivery: null,
    };
  }

  // 1. Supporting documents: store each file, then save the list with file links.
  if (input.supportingFiles.length > 0) {
    const uploaded = new Map<string, SupportingDocumentRecord>();
    for (const pending of input.supportingFiles) {
      try {
        const fd = new FormData();
        fd.append("deliveryId", delivery.id);
        fd.append("file", pending.file);
        const res = await fetch("/api/deliveries/supporting-documents", { method: "POST", body: fd });
        const data = (await res.json().catch(() => null)) as { ok?: boolean; message?: string; fileUrl?: string | null } | null;
        if (!res.ok || !data?.ok) {
          failures.push(`${pending.file.name}: ${data?.message ?? "upload failed"}`);
          continue;
        }
        const stop = resolveSavedDropoff(delivery, pending.formDropoffId, pending.sequence);
        uploaded.set(pending.file.name.toLowerCase(), {
          id: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: pending.file.name,
          dropoffId: stop?.id ?? null,
          storeName: stop?.storeName ?? null,
          uploadedAt: new Date().toISOString(),
          ...(data.fileUrl ? { fileUrl: data.fileUrl } : {}),
        });
        uploadedSupporting += 1;
      } catch {
        failures.push(`${pending.file.name}: the server could not be reached`);
      }
    }

    if (uploaded.size > 0) {
      const existing = (delivery.supportingDocuments ?? []) as SupportingDocumentItem[];
      const merged: SupportingDocumentItem[] = existing.map(
        (doc) => uploaded.get(getSupportingDocName(doc).toLowerCase()) ?? doc,
      );
      for (const [key, record] of uploaded) {
        if (!existing.some((doc) => getSupportingDocName(doc).toLowerCase() === key)) merged.push(record);
      }
      try {
        const res = await fetch("/api/deliveries", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "correct_financials",
            deliveryId: delivery.id,
            expectedVersion: delivery.version ?? 1,
            reason: "Attached supporting documents",
            changes: { supportingDocuments: merged },
            fallbackRecord: { ...delivery, supportingDocuments: merged },
          }),
        });
        const data = (await res.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
        if (!res.ok || !data?.ok) {
          failures.push(`Supporting document links: ${data?.message ?? "could not be saved"}`);
        }
      } catch {
        failures.push("Supporting document links: the server could not be reached");
      }
    }
  }

  // 2. PODs: one per Location; a successful upload marks the Location as having its POD.
  for (const pending of input.podFiles) {
    const stop = resolveSavedDropoff(delivery, pending.formDropoffId, pending.sequence);
    if (!stop) {
      failures.push(`${pending.file.name}: Location #${pending.sequence} was not found after saving`);
      continue;
    }
    try {
      const fd = new FormData();
      fd.append("deliveryId", delivery.id);
      fd.append("dropoffId", stop.id);
      fd.append("action", "upload");
      fd.append("file", pending.file);
      const res = await fetch("/api/deliveries/documents", { method: "POST", body: fd });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
      if (!res.ok || !data?.ok) {
        failures.push(`POD for ${stop.storeName || stop.destinationArea || `Location #${stop.sequence}`}: ${data?.message ?? "upload failed"}`);
        continue;
      }
      uploadedPods += 1;
    } catch {
      failures.push(`POD for ${stop.storeName || `Location #${stop.sequence}`}: the server could not be reached`);
    }
  }

  delivery = (await fetchSavedDelivery(input.deliveryId)) ?? delivery;
  return { uploadedPods, uploadedSupporting, failures, delivery };
}
