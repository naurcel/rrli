import { isTestRunner } from "../../lib/config/test-mode.ts";
import type {
  DeliveryRateBasis,
  TruckOwnership,
  TruckType,
} from "./delivery-domain.ts";

export type { DeliveryRateBasis, TruckOwnership } from "./delivery-domain.ts";

export type TruckStorageCapability = "Freezer" | "Chilled" | "Dry" | (string & {});

export type FleetTruck = {
  id: string;
  plateNumber: string;
  truckType: TruckType;
  storageCapability?: TruckStorageCapability;
  ownershipType: TruckOwnership;
  rateBasis: DeliveryRateBasis;
  provider: string | null;
  contactPerson?: string | null;
  driverName?: string | null;
  helperName?: string | null;
};

export const OWNED_TRUCKS = [
  { id: "20000000-0000-4000-8000-000000000001", plateNumber: "NGS 4281", truckType: "6-Wheeler", storageCapability: "Freezer", ownershipType: "Owned", rateBasis: "Redeemed Rate", provider: null, contactPerson: null },
  { id: "20000000-0000-4000-8000-000000000002", plateNumber: "DAA 7310", truckType: "6-Wheeler", storageCapability: "Chilled", ownershipType: "Owned", rateBasis: "Redeemed Rate", provider: null, contactPerson: null },
  { id: "20000000-0000-4000-8000-000000000003", plateNumber: "CBZ 1187", truckType: "10-Wheeler", storageCapability: "Dry", ownershipType: "Owned", rateBasis: "Redeemed Rate", provider: null, contactPerson: null },
  { id: "20000000-0000-4000-8000-000000000004", plateNumber: "NBE 9042", truckType: "4-Wheeler", storageCapability: "Chilled", ownershipType: "Owned", rateBasis: "Redeemed Rate", provider: null, contactPerson: null },
  { id: "20000000-0000-4000-8000-000000000005", plateNumber: "ABX 2201", truckType: "4-Wheeler", storageCapability: "Freezer", ownershipType: "Owned", rateBasis: "Redeemed Rate", provider: null, contactPerson: null },
  { id: "20000000-0000-4000-8000-000000000006", plateNumber: "XCY 6612", truckType: "4-Wheeler", storageCapability: "Dry", ownershipType: "Owned", rateBasis: "Redeemed Rate", provider: null, contactPerson: null },
] as const satisfies readonly FleetTruck[];

export const SUBCONTRACTED_TRUCKS = [
  { id: "21000000-0000-4000-8000-000000000001", plateNumber: "KLM 4821", truckType: "4-Wheeler", storageCapability: "Dry", ownershipType: "Subcontracted", rateBasis: "Trucker Rate", provider: "Northline Hauling", driverName: "Adrian Cruz", helperName: "Rogelio Ramos", contactPerson: "Adrian Cruz" },
  { id: "21000000-0000-4000-8000-000000000002", plateNumber: "PQR 7156", truckType: "6-Wheeler", storageCapability: "Chilled", ownershipType: "Subcontracted", rateBasis: "Trucker Rate", provider: "Silverroad Transport", driverName: "Maribel Santos", helperName: "Danilo Castro", contactPerson: "Maribel Santos" },
  { id: "21000000-0000-4000-8000-000000000003", plateNumber: "TUV 3098", truckType: "10-Wheeler", storageCapability: "Dry", ownershipType: "Subcontracted", rateBasis: "Trucker Rate", provider: "Primeway Logistics", driverName: "Leo Navarro", helperName: "Nestor Reyes", contactPerson: "Leo Navarro" },
  { id: "21000000-0000-4000-8000-000000000004", plateNumber: "BCD 8642", truckType: "4-Wheeler", storageCapability: "Chilled", ownershipType: "Subcontracted", rateBasis: "Trucker Rate", provider: "Eastgate Carriers", driverName: "Ramon Lim", helperName: "Jose Garcia", contactPerson: "Ramon Lim" },
  { id: "21000000-0000-4000-8000-000000000005", plateNumber: "HJK 2207", truckType: "6-Wheeler", storageCapability: "Freezer", ownershipType: "Subcontracted", rateBasis: "Trucker Rate", provider: "Roadcrest Freight", driverName: "Angela Ramos", helperName: "Carlos Dizon", contactPerson: "Angela Ramos" },
  { id: "21000000-0000-4000-8000-000000000006", plateNumber: "MNP 5934", truckType: "4-Wheeler", storageCapability: "Dry", ownershipType: "Subcontracted", rateBasis: "Trucker Rate", provider: "Metrohaul Services", driverName: "Joel Mendoza", helperName: "Eduardo Cruz", contactPerson: "Joel Mendoza" },
  { id: "21000000-0000-4000-8000-000000000007", plateNumber: "STX 1479", truckType: "10-Wheeler", storageCapability: "Dry", ownershipType: "Subcontracted", rateBasis: "Trucker Rate", provider: "Summit Cargo Lines", driverName: "Carla Reyes", helperName: "Albert Villanueva", contactPerson: "Carla Reyes" },
  { id: "21000000-0000-4000-8000-000000000008", plateNumber: "VWX 6385", truckType: "6-Wheeler", storageCapability: "Chilled", ownershipType: "Subcontracted", rateBasis: "Trucker Rate", provider: "Harborlink Transport", driverName: "Dennis Flores", helperName: "Arnel Bautista", contactPerson: "Dennis Flores" },
  { id: "21000000-0000-4000-8000-000000000009", plateNumber: "EFG 9013", truckType: "4-Wheeler", storageCapability: "Dry", ownershipType: "Subcontracted", rateBasis: "Trucker Rate", provider: "Greenlane Hauling", driverName: "Nina Garcia", helperName: "Michael Soriano", contactPerson: "Nina Garcia" },
  { id: "21000000-0000-4000-8000-000000000010", plateNumber: "JRS 3760", truckType: "6-Wheeler", storageCapability: "Freezer", ownershipType: "Subcontracted", rateBasis: "Trucker Rate", provider: "Transpeak Logistics", driverName: "Victor Aquino", helperName: "Renato Dela Cruz", contactPerson: "Victor Aquino" },
  { id: "21000000-0000-4000-8000-000000000011", plateNumber: "XYZ 9102", truckType: "6-Wheeler", storageCapability: "Chilled", ownershipType: "Subcontracted", rateBasis: "Trucker Rate", provider: "Apex Cargo Movers", driverName: "Danilo Ramos", helperName: "Paolo Morales", contactPerson: "Danilo Ramos" },
  { id: "21000000-0000-4000-8000-000000000012", plateNumber: "NKL 3824", truckType: "4-Wheeler", storageCapability: "Dry", ownershipType: "Subcontracted", rateBasis: "Trucker Rate", provider: "Southwind Freight", driverName: "Grace Bautista", helperName: "Bryan David", contactPerson: "Grace Bautista" },
  { id: "21000000-0000-4000-8000-000000000013", plateNumber: "WXY 4819", truckType: "10-Wheeler", storageCapability: "Dry", ownershipType: "Subcontracted", rateBasis: "Trucker Rate", provider: "Pacific Link Haulers", driverName: "Ernesto Dizon", helperName: "Felipe Gomez", contactPerson: "Ernesto Dizon" },
  { id: "21000000-0000-4000-8000-000000000014", plateNumber: "BVC 1928", truckType: "6-Wheeler", storageCapability: "Freezer", ownershipType: "Subcontracted", rateBasis: "Trucker Rate", provider: "Polar Express Logistics", driverName: "Theresa Ocampo", helperName: "Jerry Pascual", contactPerson: "Theresa Ocampo" },
  { id: "21000000-0000-4000-8000-000000000015", plateNumber: "QWE 7341", truckType: "4-Wheeler", storageCapability: "Dry", ownershipType: "Subcontracted", rateBasis: "Trucker Rate", provider: "Golden Route Transport", driverName: "Fernando Tan", helperName: "Mark Anthony", contactPerson: "Fernando Tan" },
] as const satisfies readonly FleetTruck[];

export const KNOWN_FREEZER_PLATES = new Set([
  "NGS 4281",
  "ABX 2201",
  "HJK 2207",
  "JRS 3760",
  "BVC 1928",
]);

export const KNOWN_CHILLED_PLATES = new Set([
  "DAA 7310",
  "NBE 9042",
  "PQR 7156",
  "BCD 8642",
  "VWX 6385",
  "XYZ 9102",
]);

export const KNOWN_REFRIGERATED_PLATES = new Set([
  ...KNOWN_FREEZER_PLATES,
  ...KNOWN_CHILLED_PLATES,
]);

export function getTruckStorageCapability(
  plateNumber: string,
  explicitCapability?: TruckStorageCapability | string | null,
): TruckStorageCapability {
  if (explicitCapability) {
    const trimmed = explicitCapability.trim();
    const norm = trimmed.toLowerCase();
    if (norm === "freezer") return "Freezer";
    if (norm === "chilled") return "Chilled";
    if (norm === "dry") return "Dry";
    if (norm === "unknown") return "Unknown";
    if (norm === "refrigerated" || norm === "cold") {
      const normalizedPlate = plateNumber.trim().toUpperCase().replace(/\s+/g, " ");
      if (KNOWN_CHILLED_PLATES.has(normalizedPlate)) return "Chilled";
      return "Freezer";
    }
    if (trimmed.length > 0 && !/\bwheeler\b/i.test(trimmed)) {
      return trimmed;
    }
  }
  const normalized = plateNumber.trim().toUpperCase().replace(/\s+/g, " ");
  if (KNOWN_FREEZER_PLATES.has(normalized)) return "Freezer";
  if (KNOWN_CHILLED_PLATES.has(normalized)) return "Chilled";
  return "Dry";
}

/**
 * Derives truck storage capability from a recorded delivery temperature.
 * Falls back to "Unknown" when no valid temperature or keyword is present.
 */
export function classifyStorageCapabilityFromTemperature(
  temperature?: string | null,
): TruckStorageCapability {
  const raw = String(temperature ?? "").trim();
  if (!raw) return "Unknown";
  const lower = raw.toLowerCase();
  if (lower === "unknown" || lower === "n/a" || lower === "na" || lower === "-") {
    return "Unknown";
  }
  if (lower.includes("freezer") || lower.includes("frozen")) return "Freezer";
  if (lower.includes("chill") || lower.includes("cool")) return "Chilled";
  if (lower.includes("dry") || lower.includes("ambient")) return "Dry";

  const match = raw.match(/-?\d+(?:\.\d+)?/);
  if (!match) return "Unknown";
  const tempVal = Number(match[0]);
  if (!Number.isFinite(tempVal)) return "Unknown";
  if (tempVal <= 0) return "Freezer";
  if (tempVal <= 10) return "Chilled";
  return "Dry";
}

export function getTruckClassificationLabel(
  truckType: TruckType,
  capability: TruckStorageCapability,
): string {
  return `${truckType} · ${capability}`;
}

export const TRUCK_CLASSIFICATION_FILTER_OPTIONS = [
  { value: "all", label: "All Classifications" },
  { value: "freezer", label: "Freezer" },
  { value: "chilled", label: "Chilled" },
  { value: "dry", label: "Dry" },
] as const;

export type TruckClassificationFilterKey =
  | (typeof TRUCK_CLASSIFICATION_FILTER_OPTIONS)[number]["value"]
  | "refrigerated"
  | "cold";

export const TRUCK_PERFORMANCE_FILTER_OPTIONS = [
  { value: "all", label: "All Performance Tiers" },
  { value: "top_performing", label: "Top Performing (Net Profit > ₱0)" },
  { value: "high_value", label: "Highest Value (Revenue ≥ ₱50k)" },
  { value: "active", label: "Active in Period (≥ 1 Trip)" },
] as const;

export type TruckPerformanceFilterKey = (typeof TRUCK_PERFORMANCE_FILTER_OPTIONS)[number]["value"];

export const FLEET_TRUCKS: readonly FleetTruck[] = [
  ...OWNED_TRUCKS,
  ...SUBCONTRACTED_TRUCKS,
];

export const dynamicFleetTrucks: FleetTruck[] = [];
export const deletedTruckPlateNumbers = new Set<string>();

export function getFleetTrucks(): readonly FleetTruck[] {
  const baseTrucks = !isTestRunner ? OWNED_TRUCKS.slice(0, 1) : FLEET_TRUCKS;
  const byIdOrPlate = new Map<string, FleetTruck>();
  for (const truck of baseTrucks) {
    if (deletedTruckPlateNumbers.has(truck.plateNumber.toUpperCase())) continue;
    byIdOrPlate.set(truck.id, truck);
  }
  for (const truck of dynamicFleetTrucks) {
    if (deletedTruckPlateNumbers.has(truck.plateNumber.toUpperCase())) continue;
    // Remove any existing entry with the same plate number if ID differs
    for (const [key, existing] of byIdOrPlate.entries()) {
      if (existing.plateNumber.toUpperCase() === truck.plateNumber.toUpperCase()) {
        byIdOrPlate.delete(key);
      }
    }
    byIdOrPlate.set(truck.id, truck);
  }
  return [...byIdOrPlate.values()];
}

export function getOwnedTrucks(): readonly FleetTruck[] {
  return getFleetTrucks().filter((truck) => truck.ownershipType === "Owned");
}

export function getSubcontractedTrucks(): readonly FleetTruck[] {
  return getFleetTrucks().filter((truck) => truck.ownershipType === "Subcontracted");
}

export function registerFleetTruck(truck: FleetTruck): { ok: true; truck: FleetTruck } | { ok: false; error: string } {
  const normalizedPlate = truck.plateNumber.trim().toUpperCase();
  if (!normalizedPlate) {
    return { ok: false, error: "Plate number is required." };
  }

  const existing = getFleetTrucks().some(
    (existingTruck) => existingTruck.plateNumber.toUpperCase() === normalizedPlate,
  );
  if (existing) {
    return { ok: false, error: `Truck with plate number "${normalizedPlate}" already exists.` };
  }

  const registered: FleetTruck = {
    ...truck,
    plateNumber: normalizedPlate,
    storageCapability: truck.storageCapability ?? getTruckStorageCapability(normalizedPlate),
    driverName:
      truck.ownershipType === "Subcontracted"
        ? (truck.driverName?.trim() || truck.contactPerson?.trim() || null)
        : null,
    helperName:
      truck.ownershipType === "Subcontracted"
        ? (truck.helperName?.trim() || null)
        : null,
  };
  dynamicFleetTrucks.push(registered);
  deletedTruckPlateNumbers.delete(normalizedPlate);
  return { ok: true, truck: registered };
}

export function updateFleetTruck(
  originalIdentifier: string,
  updates: {
    plateNumber: string;
    truckType: TruckType;
    storageCapability?: TruckStorageCapability;
    ownershipType: TruckOwnership;
    rateBasis?: DeliveryRateBasis;
    provider?: string | null;
    contactPerson?: string | null;
    driverName?: string | null;
    helperName?: string | null;
  },
):
  | { ok: true; truck: FleetTruck }
  | { ok: false; code: "NOT_FOUND" | "DUPLICATE_PLATE" | "VALIDATION_ERROR"; error: string } {
  const normalizedOriginal = originalIdentifier.trim().toUpperCase();
  const currentFleet = getFleetTrucks();
  const target = currentFleet.find(
    (t) => t.id === originalIdentifier || t.plateNumber.toUpperCase() === normalizedOriginal,
  );
  if (!target) {
    return { ok: false, code: "NOT_FOUND", error: "Truck not found." };
  }

  const normalizedNextPlate = updates.plateNumber.trim().toUpperCase();
  if (!normalizedNextPlate) {
    return { ok: false, code: "VALIDATION_ERROR", error: "Plate number is required." };
  }

  const duplicate = currentFleet.some(
    (t) =>
      t.id !== target.id &&
      t.plateNumber.toUpperCase() !== target.plateNumber.toUpperCase() &&
      t.plateNumber.toUpperCase() === normalizedNextPlate,
  );
  if (duplicate) {
    return {
      ok: false,
      code: "DUPLICATE_PLATE",
      error: `Truck with plate number "${normalizedNextPlate}" already exists.`,
    };
  }

  const oldPlateUpper = target.plateNumber.toUpperCase();
  if (oldPlateUpper !== normalizedNextPlate) {
    deletedTruckPlateNumbers.add(oldPlateUpper);
  }
  deletedTruckPlateNumbers.delete(normalizedNextPlate);

  const rateBasis =
    updates.rateBasis ??
    (updates.ownershipType === "Owned" ? "Redeemed Rate" : "Trucker Rate");

  const resolvedDriver =
    updates.ownershipType === "Subcontracted"
      ? (updates.driverName?.trim() || updates.contactPerson?.trim() || null)
      : null;
  const resolvedHelper =
    updates.ownershipType === "Subcontracted"
      ? (updates.helperName?.trim() || null)
      : null;

  const updatedTruck: FleetTruck = {
    ...target,
    plateNumber: normalizedNextPlate,
    truckType: updates.truckType,
    storageCapability: updates.storageCapability ?? target.storageCapability,
    ownershipType: updates.ownershipType,
    rateBasis,
    provider: updates.ownershipType === "Subcontracted" ? (updates.provider?.trim() || null) : null,
    contactPerson: updates.ownershipType === "Subcontracted" ? (updates.contactPerson?.trim() || resolvedDriver || null) : null,
    driverName: resolvedDriver,
    helperName: resolvedHelper,
  };

  const dynIndex = dynamicFleetTrucks.findIndex(
    (t) => t.id === target.id || t.plateNumber.toUpperCase() === oldPlateUpper,
  );
  if (dynIndex >= 0) {
    dynamicFleetTrucks[dynIndex] = updatedTruck;
  } else {
    dynamicFleetTrucks.push(updatedTruck);
  }

  return { ok: true, truck: updatedTruck };
}

export function deleteFleetTruck(identifier: string): { ok: true } | { ok: false; error: string } {
  const normalized = identifier.trim().toUpperCase();
  const all = [...FLEET_TRUCKS, ...dynamicFleetTrucks];
  const target = all.find(
    (t) => t.id === identifier || t.plateNumber.toUpperCase() === normalized,
  );
  if (!target || deletedTruckPlateNumbers.has(target.plateNumber.toUpperCase())) {
    return { ok: false, error: "TRUCK_NOT_FOUND" };
  }
  deletedTruckPlateNumbers.add(target.plateNumber.toUpperCase());
  const dynIndex = dynamicFleetTrucks.findIndex(
    (t) => t.id === target.id || t.plateNumber.toUpperCase() === target.plateNumber.toUpperCase(),
  );
  if (dynIndex >= 0) {
    dynamicFleetTrucks.splice(dynIndex, 1);
  }
  return { ok: true };
}

export function resetDynamicFleetTrucks(): void {
  dynamicFleetTrucks.length = 0;
  deletedTruckPlateNumbers.clear();
}

export const DEFAULT_TRUCK_TYPES = ["4-Wheeler", "6-Wheeler", "10-Wheeler"] as const;
export const ROUTEX_CUSTOM_TRUCK_TYPES_STORAGE_KEY = "routex_custom_truck_types";
export const ROUTEX_TRUCK_TYPES_CHANGED_EVENT = "routex:truck-types-changed";

export function readCustomTruckTypes(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(ROUTEX_CUSTOM_TRUCK_TYPES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === "string" && s.trim().length > 0) : [];
  } catch {
    return [];
  }
}

export function saveCustomTruckType(size: string): string[] {
  const clean = size.trim();
  if (!clean) return readCustomTruckTypes();
  if (typeof window === "undefined") return [];
  try {
    const existing = readCustomTruckTypes();
    const lower = clean.toLowerCase();
    const alreadyExists =
      DEFAULT_TRUCK_TYPES.some((d) => d.toLowerCase() === lower) ||
      existing.some((e) => e.toLowerCase() === lower);
    if (!alreadyExists) {
      const updated = [...existing, clean];
      window.localStorage.setItem(ROUTEX_CUSTOM_TRUCK_TYPES_STORAGE_KEY, JSON.stringify(updated));
      window.dispatchEvent(new CustomEvent(ROUTEX_TRUCK_TYPES_CHANGED_EVENT, { detail: clean }));
      return updated;
    }
    return existing;
  } catch {
    return [];
  }
}

export function getAllAvailableTruckTypes(existingTrucks: { truckType?: string }[] = []): string[] {
  const custom = readCustomTruckTypes();
  const set = new Set<string>(DEFAULT_TRUCK_TYPES);
  for (const c of custom) set.add(c);
  for (const t of existingTrucks) {
    if (t.truckType && t.truckType.trim()) {
      set.add(t.truckType.trim());
    }
  }
  return Array.from(set);
}
