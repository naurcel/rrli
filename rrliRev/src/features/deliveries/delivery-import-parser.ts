import * as XLSX from "xlsx";
import type { TruckTemperature, TruckType } from "./delivery-domain.ts";
import { getFleetTrucks, type FleetTruck } from "./truck-registry.ts";
import { getFleetCrew } from "./driver-registry.ts";
import { isValidPlateNumber, normalizePlateNumber, PLATE_NUMBER_FORMAT_MESSAGE } from "./plate-number.ts";
import {
  classifyTruckTemperature,
  detectExcelCellHighlight,
  type TruckStorageClassification,
} from "./truck-classification.ts";

export type StagedDropoff = {
  storeName: string;
  destinationArea: string;
  dropoffCount?: number;
  entryFee: number | null;
};

export type StagedValidationIssue = {
  field: string;
  message: string;
};

export type StagedDeliveryRow = {
  id: string;
  rowNumber: number;
  waybillNumber: string;
  deliveryDate: string;
  clientName: string;
  plateNumber: string;
  truckType: TruckType;
  truckOwnership: "Owned" | "Subcontracted";
  truckTemperature: TruckTemperature;
  origin: string;
  distanceKm: number;
  fuelRate: number;
  deliveryRate: number;
  totalExpenses: number | null;
  dieselExpenses: number | null;
  tollGateExpenses: number | null;
  tollGateBreakdown: string;
  driverDailyRate: number | null;
  driverAllowance: number | null;
  driverName: string | null;
  helperDailyRate: number | null;
  helperAllowance: number | null;
  helperName: string | null;
  /** Second helper, when the trip had two. Helper pay is the total for both. */
  helper2Name?: string | null;
  otherExpenses: number | null;
  entryFees?: number | null;
  notes?: string | null;
  dropoffs: StagedDropoff[];
  status: "ready" | "needs_attention" | "duplicate";
  issues: StagedValidationIssue[];
  isNewTruck?: boolean;
  isNewDriver?: boolean;
  isNewHelper?: boolean;
  isNewClient?: boolean;
  storageClassification?: TruckStorageClassification;
  ownershipSource?: "highlight_yellow" | "highlight_blue" | "registered" | "label" | "context" | "default" | "uncertain";
  ownershipUncertain?: boolean;
  temperatureUncertain?: boolean;
  isSecondTrip?: boolean;
  tripNumber?: number;
  expectedCompletionStatus?: "Completed" | "Incomplete";
};

export type ImportParseResult = {
  rows: StagedDeliveryRow[];
  totalRawRows: number;
  totalGroupedDeliveries: number;
  readyCount: number;
  attentionCount: number;
  duplicateCount: number;
  ownedCount: number;
  subconCount: number;
  existingTrucksMatched: number;
  newTrucksToCreate: number;
  existingCrewMatched: number;
  newCrewToCreate: number;
  autoCompletedCount: number;
  incompleteCount: number;
  errors: string[];
};

export function normalizeTruckType(raw: string | null | undefined): TruckType {
  if (!raw) return "6-Wheeler";
  const str = raw.trim().toUpperCase();
  if (str.includes("10") || str.includes("10W")) return "10-Wheeler";
  if (str.includes("6") || str.includes("6W") || str.includes("4T")) return "6-Wheeler";
  if (str.includes("4") || str.includes("2T") || str.includes("4W")) return "4-Wheeler";
  return "6-Wheeler";
}

/**
 * Standard RFC 4180 Delimited Text Parser.
 * Handles commas, tabs, semicolons, quoted cells with internal commas/quotes, and CRLF newlines.
 */
export function parseDelimitedText(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, ""); // Strip UTF-8 BOM if present
  if (!clean.trim()) return [];

  // Auto-detect delimiter from first non-empty line: tab, semicolon, or comma
  const firstLine = clean.split(/\r?\n/).find((l) => l.trim().length > 0) ?? "";
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const semiCount = (firstLine.match(/;/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;

  let delimiter = ",";
  if (tabCount > commaCount && tabCount > semiCount) {
    delimiter = "\t";
  } else if (semiCount > commaCount && semiCount > tabCount) {
    delimiter = ";";
  }

  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const char = clean[i];
    const nextChar = clean[i + 1];

    if (inQuotes) {
      if (char === '"') {
        if (nextChar === '"') {
          currentCell += '"';
          i++; // Skip escaped quote
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += char;
      }
    } else {
      if (char === '"') {
        inQuotes = true;
      } else if (char === delimiter) {
        currentRow.push(currentCell.trim());
        currentCell = "";
      } else if (char === "\r") {
        if (nextChar === "\n") i++;
        currentRow.push(currentCell.trim());
        if (currentRow.some((c) => c.length > 0)) {
          rows.push(currentRow);
        }
        currentRow = [];
        currentCell = "";
      } else if (char === "\n") {
        currentRow.push(currentCell.trim());
        if (currentRow.some((c) => c.length > 0)) {
          rows.push(currentRow);
        }
        currentRow = [];
        currentCell = "";
      } else {
        currentCell += char;
      }
    }
  }

  // Push remainder
  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    if (currentRow.some((c) => c.length > 0)) {
      rows.push(currentRow);
    }
  }

  return rows;
}

function cleanNumeric(val: unknown): number | null {
  if (val == null) return null;
  if (typeof val === "number") return Number.isFinite(val) ? val : null;
  const str = String(val).trim().replace(/[₱$,\s]/g, "");
  if (!str) return null;
  const num = Number(str);
  return Number.isFinite(num) ? num : null;
}

const DASH_CELL = /^[-\u2013\u2014]+$/;
const SECOND_TRIP_NOTE = /\b(2nd|second)\s*trip\b/i;

/**
 * Reads an expense cell. Daily trip reports write "-" for "nothing charged", and a
 * second trip carries a "2ND TRIP" note where the shared costs would be. Both are a
 * known zero. A truly blank cell stays unknown (null), never zero.
 */
function cleanAmount(val: unknown, options?: { noteMeansZero?: boolean }): number | null {
  if (typeof val === "string") {
    const text = val.trim();
    if (DASH_CELL.test(text)) return 0;
    if (options?.noteMeansZero && SECOND_TRIP_NOTE.test(text)) return 0;
  }
  return cleanNumeric(val);
}

/** A crew name cell: blank or "-" means no name was written. */
function cleanCrewName(val: unknown): string {
  const text = String(val ?? "").replace(/\s+/g, " ").trim();
  return DASH_CELL.test(text) ? "" : text;
}

/** Splits a helper cell that lists more than one person (one per line, or "/" or "&"). */
function splitCrewNames(val: unknown): string[] {
  return String(val ?? "")
    .split(/\r?\n|\/|&/)
    .map((name) => cleanCrewName(name))
    .filter(Boolean);
}

const TRUCK_TYPE_LIKE = /^(\d+\s*(t|w|wheeler)|10\s*w(heeler)?|wing\s*van|elf)$/i;
const TEMPERATURE_LIKE = /^([+-]?\d+(\.\d+)?\s*(°\s*)?c?|dry|chilled|freezer|frozen|ambient)$/i;

function normalizeDate(raw: string): string {
  const str = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return str;
  }
  // Try MM/DD/YYYY or DD/MM/YYYY
  const slashParts = str.split(/[/.-]/).map((p) => p.trim());
  if (slashParts.length === 3) {
    if (slashParts[0].length === 4) {
      // YYYY-MM-DD
      const y = slashParts[0];
      const m = slashParts[1].padStart(2, "0");
      const d = slashParts[2].padStart(2, "0");
      return `${y}-${m}-${d}`;
    }
    // Assume MM/DD/YYYY if month <= 12
    const m = slashParts[0].padStart(2, "0");
    const d = slashParts[1].padStart(2, "0");
    const y = slashParts[2].length === 2 ? `20${slashParts[2]}` : slashParts[2];
    return `${y}-${m}-${d}`;
  }
  return str;
}

export function normalizeTemperature(raw: string): TruckTemperature {
  const str = raw.trim();
  if (!str) return "-18°C";
  if (/^[+-]?\d+(?:\.\d+)?\s*°?[Cc]?$/i.test(str)) {
    const numPart = str.replace(/[°Cc\s]/g, "");
    return `${numPart}°C`;
  }
  const match = str.match(/^([+-]?\d+(?:\.\d+)?)/);
  if (match) {
    return `${match[1]}°C`;
  }
  return str;
}

/**
 * Builds a normalized composite fingerprint for a delivery trip so rows with
 * missing waybills can still be matched against already-recorded/imported trips.
 */
export function buildDeliveryTripFingerprint(input: {
  deliveryDate?: string | null;
  plateNumber?: string | null;
  clientName?: string | null;
  deliveryRate?: number | null;
  tripNumber?: number | null;
  isSecondTrip?: boolean | null;
  dropoffs?: ReadonlyArray<{ storeName?: string | null }>;
}): string | null {
  const date = (input.deliveryDate ?? "").trim();
  const plate = (input.plateNumber ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  const client = (input.clientName ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!date || !plate || !client) return null;
  const rate =
    input.deliveryRate != null && Number.isFinite(Number(input.deliveryRate))
      ? Number(input.deliveryRate).toFixed(2)
      : "0.00";
  const stores = (input.dropoffs ?? [])
    .map((d) => (d.storeName ?? "").trim().toLowerCase().replace(/\s+/g, " "))
    .filter(Boolean)
    .sort()
    .join(",");
  const tripSeq = input.isSecondTrip ? "2" : String(input.tripNumber ?? 1);
  return `${date}|${plate}|${client}|${rate}|${stores}|trip:${tripSeq}`;
}

/**
 * Validates a single staged delivery row.
 */
export function validateStagedRow(
  row: StagedDeliveryRow,
  existingWaybills?: Set<string>,
  seenInBatch?: Set<string>,
  existingTripFingerprints?: Map<string, string>,
  seenTripFingerprintsInBatch?: Set<string>,
): {
  status: "ready" | "needs_attention" | "duplicate";
  issues: StagedValidationIssue[];
  expectedCompletionStatus: "Completed" | "Incomplete";
} {
  const issues: StagedValidationIssue[] = [];

  // 1. Waybill validation
  const wb = row.waybillNumber.trim();
  if (!wb) {
    const tripFingerprint = buildDeliveryTripFingerprint(row);
    if (tripFingerprint && existingTripFingerprints?.has(tripFingerprint)) {
      const matchedWaybill = existingTripFingerprints.get(tripFingerprint);
      return {
        status: "duplicate",
        issues: [
          {
            field: "waybillNumber",
            message: matchedWaybill
              ? `Missing waybill, but a matching delivery (${matchedWaybill}) already exists in the system (will be skipped).`
              : "Missing waybill, but a matching delivery already exists in the system (will be skipped).",
          },
        ],
        expectedCompletionStatus: "Completed",
      };
    }
    if (tripFingerprint && seenTripFingerprintsInBatch?.has(tripFingerprint)) {
      return {
        status: "duplicate",
        issues: [
          {
            field: "waybillNumber",
            message:
              "Missing waybill, and a matching delivery already appears earlier in this import batch (will be skipped).",
          },
        ],
        expectedCompletionStatus: "Completed",
      };
    }
    // SRS FR-002: a subcontracted trip without an issued waybill gets a provisional one on import.
    if (row.truckOwnership !== "Subcontracted") {
      issues.push({ field: "waybillNumber", message: "Waybill number is required for owned trucks." });
    }
  } else if (wb.length < 3) {
    issues.push({ field: "waybillNumber", message: "Waybill number must be at least 3 characters." });
  } else if (existingWaybills?.has(wb)) {
    return {
      status: "duplicate",
      issues: [{ field: "waybillNumber", message: `Waybill ${wb} already exists in the system (will be skipped).` }],
      expectedCompletionStatus: "Completed",
    };
  } else if (seenInBatch && seenInBatch.has(wb)) {
    return {
      status: "duplicate",
      issues: [{ field: "waybillNumber", message: `Duplicate waybill ${wb} detected within this import batch.` }],
      expectedCompletionStatus: "Completed",
    };
  }

  // 2. Date validation
  const d = row.deliveryDate.trim();
  if (!d) {
    issues.push({ field: "deliveryDate", message: "Delivery date is required." });
  } else if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) {
    issues.push({ field: "deliveryDate", message: "Date must be YYYY-MM-DD." });
  } else if (d < "2024-01-01") {
    issues.push({ field: "deliveryDate", message: "Date cannot be earlier than company foundation (2024)." });
  }

  // 3. Client Name
  if (!row.clientName.trim()) {
    issues.push({ field: "clientName", message: "Client name is required." });
  }

  // 4. Truck Plate & Classification Warnings
  if (!row.plateNumber.trim()) {
    issues.push({ field: "plateNumber", message: "Truck plate number is required." });
  } else if (row.isNewTruck && !isValidPlateNumber(row.plateNumber)) {
    // A new truck gets registered from the import, so its plate must follow the format.
    issues.push({ field: "plateNumber", message: PLATE_NUMBER_FORMAT_MESSAGE });
  }
  if (row.ownershipUncertain) {
    issues.push({
      field: "truckOwnership",
      message: "Truck ownership unconfirmed (no cell highlight or label). Confirm Owned or Subcontracted.",
    });
  }
  if (row.temperatureUncertain) {
    issues.push({
      field: "truckTemperature",
      message: "Temperature missing or outside defined ranges (-25..-15°C Freezer, 0..8°C Chilled, 15..25°C Dry). Confirm truck type.",
    });
  }

  // 5. Revenue
  if (row.deliveryRate == null || row.deliveryRate <= 0) {
    issues.push({ field: "deliveryRate", message: "Delivery revenue must be greater than ₱0." });
  }

  // 6. Expenses non-negative checks
  if (row.truckOwnership === "Subcontracted") {
    // For Subcontracted deliveries:
    // Do NOT force driverDailyRate, helperDailyRate, or detailed breakdown.
    if (row.totalExpenses != null && row.totalExpenses < 0) {
      issues.push({ field: "totalExpenses", message: "Total expense cannot be negative." });
    }
    if (row.otherExpenses != null && row.otherExpenses < 0) {
      issues.push({ field: "otherExpenses", message: "Other expenses cannot be negative." });
    }
  } else {
    // For Owned deliveries:
    const expenseFields: Array<[keyof StagedDeliveryRow, string]> = [
      ["dieselExpenses", "Diesel expense"],
      ["tollGateExpenses", "Toll gate expense"],
      ["driverDailyRate", "Driver daily rate"],
      ["driverAllowance", "Driver allowance"],
      ["helperDailyRate", "Helper daily rate"],
      ["helperAllowance", "Helper allowance"],
      ["otherExpenses", "Other expenses"],
      ["totalExpenses", "Total expenses"],
    ];

    for (const [key, label] of expenseFields) {
      const val = row[key];
      if (typeof val === "number" && val < 0) {
        issues.push({ field: key as string, message: `${label} cannot be negative.` });
      }
    }
  }

  // 7. Store Drop-offs
  if (!row.dropoffs || row.dropoffs.length === 0) {
    issues.push({ field: "dropoffs", message: "At least one store drop-off is required." });
  } else {
    row.dropoffs.forEach((stop, idx) => {
      if (!stop.storeName.trim() && !stop.destinationArea.trim()) {
        issues.push({ field: `dropoffs[${idx}].storeName`, message: `Store name or address required for Location #${idx + 1}.` });
      }
      if (typeof stop.entryFee === "number" && stop.entryFee < 0) {
        issues.push({ field: `dropoffs[${idx}].entryFee`, message: `Entry fee for Stop #${idx + 1} cannot be negative.` });
      }
    });
  }

  // Determine expected completion status:
  // "Completed" here means every amount is known, so the delivery finalizes once its PODs
  // are uploaded. Imports carry no POD files, so every imported Location starts flagged as
  // missing its POD. A blank expense cell is unknown, never zero.
  let expectedCompletionStatus: "Completed" | "Incomplete" = "Completed";
  if (
    !row.clientName.trim() ||
    !row.plateNumber.trim() ||
    !row.deliveryDate.trim() ||
    row.deliveryRate == null ||
    row.deliveryRate <= 0 ||
    !row.dropoffs ||
    row.dropoffs.length === 0 ||
    row.dropoffs.some((s) => !s.storeName.trim() && !s.destinationArea.trim())
  ) {
    expectedCompletionStatus = "Incomplete";
  }

  if (row.truckOwnership === "Subcontracted" && (row.totalExpenses == null || row.totalExpenses < 0)) {
    expectedCompletionStatus = "Incomplete";
  }
  if (
    row.truckOwnership !== "Subcontracted" &&
    ([row.dieselExpenses, row.tollGateExpenses, row.driverDailyRate, row.driverAllowance, row.helperDailyRate, row.helperAllowance, row.otherExpenses].some((value) => value == null) ||
      // Entry fees may be recorded per Location or once for the trip.
      (row.entryFees == null && (row.dropoffs ?? []).some((stop) => stop.entryFee == null)))
  ) {
    expectedCompletionStatus = "Incomplete";
  }

  return {
    status: issues.length === 0 ? "ready" : "needs_attention",
    issues,
    expectedCompletionStatus,
  };
}

/**
 * Parses and validates tabular rows into StagedDeliveryRows.
 * Groups multi-stop deliveries sharing the same Waybill Number.
 */
export function parseDeliveryImportFromTable(
  table: string[][],
  existingWaybills?: Set<string>,
  existingTripFingerprints?: Map<string, string>,
  registeredTrucks?: readonly FleetTruck[],
): ImportParseResult {
  if (table.length < 2) {
    return {
      rows: [],
      totalRawRows: 0,
      totalGroupedDeliveries: 0,
      readyCount: 0,
      attentionCount: 0,
      duplicateCount: 0,
      ownedCount: 0,
      subconCount: 0,
      existingTrucksMatched: 0,
      newTrucksToCreate: 0,
      existingCrewMatched: 0,
      newCrewToCreate: 0,
      autoCompletedCount: 0,
      incompleteCount: 0,
      errors: ["File contains no data rows. Must contain a header row and at least one trip record."],
    };
  }

  // Map header row to indices
  const header = table[0].map((h) => h.toLowerCase().trim());
  const findIdx = (...keywords: string[]) => findIdxExcluding([], ...keywords);
  // Partial matches skip headers that belong to a more specific column
  // (e.g. "Other Expenses" is not the total, "Driver Rate" is not the driver's name).
  function findIdxExcluding(exclude: readonly string[], ...keywords: string[]) {
    for (const k of keywords) {
      const exact = header.findIndex((h) => h === k);
      if (exact >= 0) return exact;
    }
    for (const k of keywords) {
      const partial = header.findIndex((h) => h.includes(k) && !exclude.some((term) => h.includes(term)));
      if (partial >= 0) return partial;
    }
    return -1;
  }

  const wbIdx = findIdx("waybill", "wb", "waybill number", "waybill #");
  const dateIdx = findIdx("delivery date", "trip date", "date");
  const clientIdx = findIdx("client", "client name", "customer");
  const plateIdx = findIdx("truck plate", "plate number", "plate", "truck", "vehicle");
  const truckTypeIdx = findIdx("truck type", "type", "vehicle type");
  const ownershipIdx = findIdx("ownership", "truck ownership", "classification");
  const tempIdx = findIdx("temperature", "temp", "truck temp");
  const rateIdx = findIdxExcluding(["driver", "helper", "fuel", "entry", "gate"], "delivery rate", "revenue", "rate", "earnings", "fee");
  const totalExpIdx = findIdxExcluding(["other"], "total expense", "total expenses", "expense", "expenses");
  const dieselIdx = findIdxExcluding(["rate", "price"], "diesel", "fuel", "diesel cost");
  const tollIdx = findIdx("toll gate", "tolls", "toll");
  const driverRateIdx = findIdx("driver rate", "driver daily rate");
  const driverAllowIdx = findIdx("driver allowance", "driver meals");
  const driverNameIdx = findIdxExcluding(["rate", "allowance", "meal"], "driver name", "driver");
  const helperRateIdx = findIdx("helper rate", "helper daily rate");
  const helperAllowIdx = findIdx("helper allowance", "helper meals");
  const helperNameIdx = findIdxExcluding(["rate", "allowance", "meal"], "helper name", "helper");
  const otherIdx = findIdx("other expenses", "other cost", "other");
  const storeIdx = findIdx("store name", "store", "destination store", "stop");
  const areaIdx = findIdx("destination area", "area", "destination", "city", "location");
  const feeIdx = findIdx("entry fee", "store entry fee", "gate fee");
  const dropoffCountIdx = findIdx("drop-offs", "dropoffs", "dropoff count", "stops", "number of drop-offs", "drops");
  const originIdx = findIdx("origin", "depot", "hub");
  const distanceIdx = findIdx("distance km", "distance", "km");
  const fuelRateIdx = findIdx("fuel rate", "fuel price");
  const notesIdx = findIdx("notes", "note", "remarks", "remark", "instructions", "comments");

  // Group raw rows by waybill number if present, or assign sequential id
  type RawParsedLine = {
    rowNumber: number;
    waybillNumber: string;
    deliveryDate: string;
    clientName: string;
    plateNumber: string;
    truckType: TruckType;
    truckOwnership: "Owned" | "Subcontracted";
    truckTemperature: TruckTemperature;
    origin: string;
    distanceKm: number;
    fuelRate: number;
    deliveryRate: number;
    totalExpenses: number | null;
    dieselExpenses: number | null;
    tollGateExpenses: number | null;
    driverDailyRate: number | null;
    driverAllowance: number | null;
    driverName: string | null;
    helperDailyRate: number | null;
    helperAllowance: number | null;
    helperName: string | null;
    helper2Name: string | null;
    otherExpenses: number | null;
    storeName: string;
    destinationArea: string;
    dropoffCount: number;
    entryFee: number | null;
    notes: string | null;
  };

  const lines: RawParsedLine[] = [];
  const fleetTrucks = registeredTrucks && registeredTrucks.length > 0 ? registeredTrucks : getFleetTrucks();

  for (let i = 1; i < table.length; i++) {
    const cols = table[i];
    if (cols.length === 0 || cols.every((c) => c.trim().length === 0)) continue;

    const waybill = wbIdx >= 0 ? cols[wbIdx]?.trim() || "" : "";
    const date = dateIdx >= 0 ? normalizeDate(cols[dateIdx] || "") : "";
    const client = clientIdx >= 0 ? cols[clientIdx]?.trim() || "" : "";
    const plate = plateIdx >= 0 ? normalizePlateNumber(cols[plateIdx]) : "";
    const cleanPlate = plate.replace(/\s+/g, "");
    const registeredTruck = fleetTrucks.find(
      (t) => t.plateNumber.toUpperCase().replace(/\s+/g, "") === cleanPlate,
    );

    const temp = tempIdx >= 0 ? normalizeTemperature(cols[tempIdx] || "") : "-18°C";
    const origin = originIdx >= 0 ? cols[originIdx]?.trim() || "Central Depot" : "Central Depot";
    const distance = distanceIdx >= 0 ? cleanNumeric(cols[distanceIdx]) ?? 50 : 50;
    const fuelRate = fuelRateIdx >= 0 ? cleanNumeric(cols[fuelRateIdx]) ?? 85.0 : 85.0;
    const rate = rateIdx >= 0 ? cleanNumeric(cols[rateIdx]) ?? 0 : 0;
    const diesel = dieselIdx >= 0 ? cleanAmount(cols[dieselIdx]) : null;
    const tolls = tollIdx >= 0 ? cleanAmount(cols[tollIdx], { noteMeansZero: true }) : null;
    const drvRate = driverRateIdx >= 0 ? cleanAmount(cols[driverRateIdx]) : null;
    const drvAllow = driverAllowIdx >= 0 ? cleanAmount(cols[driverAllowIdx]) : null;
    const drvName = driverNameIdx >= 0 ? cols[driverNameIdx]?.trim() || null : null;
    const hlpRate = helperRateIdx >= 0 ? cleanAmount(cols[helperRateIdx]) : null;
    const hlpAllow = helperAllowIdx >= 0 ? cleanAmount(cols[helperAllowIdx]) : null;
    // A helper cell may name two people ("A / B" or one per line).
    const hlpNames = helperNameIdx >= 0 ? splitCrewNames(cols[helperNameIdx]) : [];
    const hlpName = hlpNames[0] || null;
    const other = otherIdx >= 0 ? cleanAmount(cols[otherIdx], { noteMeansZero: true }) : null;
    const totalExpVal = totalExpIdx >= 0 ? cleanNumeric(cols[totalExpIdx]) : null;
    const store = storeIdx >= 0 ? cols[storeIdx]?.trim() || "" : "";
    const area = areaIdx >= 0 ? cols[areaIdx]?.trim() || "" : "";
    const fee = feeIdx >= 0 ? cleanAmount(cols[feeIdx], { noteMeansZero: true }) : null;
    const drops = dropoffCountIdx >= 0 ? Math.max(1, cleanNumeric(cols[dropoffCountIdx]) || 1) : 1;

    const truckType = normalizeTruckType(truckTypeIdx >= 0 ? cols[truckTypeIdx] : registeredTruck?.truckType);

    // Determine ownership. SRS v2.1 FR-016: unregistered plates default to Subcontracted
    // unless the file says otherwise (an ownership label or owned-truck expense columns).
    let ownership: "Owned" | "Subcontracted" = "Subcontracted";
    if (registeredTruck) {
      ownership = registeredTruck.ownershipType;
    } else if (ownershipIdx >= 0 && cols[ownershipIdx]) {
      ownership = cols[ownershipIdx].toLowerCase().includes("sub") ? "Subcontracted" : "Owned";
    } else if (
      plate.includes("SUBCON") ||
      plate.startsWith("SUB-") ||
      (((totalExpVal != null && totalExpVal > 0) || (other != null && other > 0)) && !diesel && !drvRate && !hlpRate)
    ) {
      ownership = "Subcontracted";
    } else if ((diesel != null && diesel > 0) || (drvRate != null && drvRate > 0) || (hlpRate != null && hlpRate > 0)) {
      ownership = "Owned";
    }

    const totalExpenses = ownership === "Subcontracted"
      ? (totalExpVal ?? other ?? null) // unknown, never zero
      : (totalExpVal ??
        // A blank cell is unknown, so the total is unknown too (never summed as zero).
        ([diesel, tolls, drvRate, drvAllow, hlpRate, hlpAllow, other, fee].some((value) => value == null)
          ? null
          : (diesel ?? 0) + (tolls ?? 0) + (drvRate ?? 0) + (drvAllow ?? 0) + (hlpRate ?? 0) + (hlpAllow ?? 0) + (other ?? 0) + (fee ?? 0)));

    lines.push({
      rowNumber: i + 1,
      waybillNumber: waybill,
      deliveryDate: date,
      clientName: client,
      plateNumber: plate,
      truckType,
      truckOwnership: ownership,
      truckTemperature: temp,
      origin,
      distanceKm: distance,
      fuelRate,
      deliveryRate: rate,
      totalExpenses,
      dieselExpenses: ownership === "Subcontracted" ? null : diesel,
      tollGateExpenses: ownership === "Subcontracted" ? null : tolls,
      driverDailyRate: ownership === "Subcontracted" ? null : drvRate,
      driverAllowance: ownership === "Subcontracted" ? null : drvAllow,
      driverName: drvName || registeredTruck?.driverName || null,
      helperDailyRate: ownership === "Subcontracted" ? null : hlpRate,
      helperAllowance: ownership === "Subcontracted" ? null : hlpAllow,
      helperName: hlpName || registeredTruck?.helperName || null,
      helper2Name: hlpNames[1] ?? null,
      otherExpenses: ownership === "Subcontracted" ? totalExpenses : other,
      storeName: store,
      destinationArea: area,
      dropoffCount: drops,
      entryFee: fee,
      notes: notesIdx >= 0 ? cols[notesIdx]?.trim() || null : null,
    });
  }

  // Aggregate by Waybill Number
  const groupedMap = new Map<string, StagedDeliveryRow>();
  const seenWaybillsInBatch = new Set<string>();
  const fleetCrew = getFleetCrew();

  for (const line of lines) {
    const key = line.waybillNumber.trim() || `UNKNOWN_ROW_${line.rowNumber}`;
    const stop: StagedDropoff = {
      // SRS v2.1: a Location needs a Store Name OR an address; only invent a name when both are blank.
      storeName: line.storeName || (line.destinationArea ? "" : line.clientName ? `${line.clientName} Store` : "Main Store"),
      destinationArea: line.destinationArea || "Metro Manila",
      dropoffCount: line.dropoffCount,
      entryFee: line.entryFee,
    };

    if (groupedMap.has(key)) {
      // Append stop to existing waybill delivery
      const existing = groupedMap.get(key)!;
      existing.dropoffs.push(stop);
    } else {
      const cleanPlate = line.plateNumber.replace(/\s+/g, "");
      const registeredTruck = fleetTrucks.find(
        (t) => t.plateNumber.toUpperCase().replace(/\s+/g, "") === cleanPlate,
      );
      const isNewTruck = !registeredTruck;

      const dName = line.driverName || "Unknown Driver";
      const hName = line.helperName || "Unknown Helper";

      const isNewDriver = Boolean(
        dName &&
        !dName.toLowerCase().includes("unknown") &&
        !fleetCrew.some(
          (c) => c.assignmentType === "Driver" && c.fullName.toLowerCase().replace(/\s+/g, " ") === dName.toLowerCase().replace(/\s+/g, " "),
        ),
      );
      const isNewHelper = Boolean(
        hName &&
        !hName.toLowerCase().includes("unknown") &&
        !fleetCrew.some(
          (c) => c.assignmentType === "Helper" && c.fullName.toLowerCase().replace(/\s+/g, " ") === hName.toLowerCase().replace(/\s+/g, " "),
        ),
      );

      // Same rule as the Excel path: a registered truck's capability wins, otherwise classify the temperature.
      const tempCheck = classifyTruckTemperature(line.truckTemperature);
      const establishedCapability =
        registeredTruck?.storageCapability === "Freezer" ||
        registeredTruck?.storageCapability === "Chilled" ||
        registeredTruck?.storageCapability === "Dry"
          ? registeredTruck.storageCapability
          : null;

      const newRow: StagedDeliveryRow = {
        id: `imp-${line.rowNumber}-${Date.now().toString(36)}`,
        rowNumber: line.rowNumber,
        waybillNumber: line.waybillNumber,
        deliveryDate: line.deliveryDate,
        clientName: line.clientName,
        plateNumber: line.plateNumber,
        truckType: line.truckType,
        truckOwnership: line.truckOwnership,
        truckTemperature: line.truckTemperature,
        origin: line.origin,
        distanceKm: line.distanceKm,
        fuelRate: line.fuelRate,
        deliveryRate: line.deliveryRate,
        totalExpenses: line.totalExpenses,
        dieselExpenses: line.dieselExpenses,
        tollGateExpenses: line.tollGateExpenses,
        tollGateBreakdown: "",
        driverDailyRate: line.driverDailyRate,
        driverAllowance: line.driverAllowance,
        driverName: dName,
        helperDailyRate: line.helperDailyRate,
        helperAllowance: line.helperAllowance,
        helperName: hName,
        helper2Name: line.helper2Name,
        otherExpenses: line.otherExpenses,
        notes: line.notes,
        dropoffs: [stop],
        status: "ready",
        issues: [],
        storageClassification: (establishedCapability ?? tempCheck.classification) as TruckStorageClassification,
        temperatureUncertain: !establishedCapability && tempCheck.classification === "Unknown",
        isNewTruck,
        isNewDriver,
        isNewHelper,
      };
      groupedMap.set(key, newRow);
    }
  }

  // Run validation on all grouped deliveries
  const rows = Array.from(groupedMap.values());
  const seenTripFingerprintsInBatch = new Set<string>();
  for (const row of rows) {
    const { status, issues, expectedCompletionStatus } = validateStagedRow(
      row,
      existingWaybills,
      seenWaybillsInBatch,
      existingTripFingerprints,
      seenTripFingerprintsInBatch,
    );
    row.status = status;
    row.issues = issues;
    row.expectedCompletionStatus = expectedCompletionStatus;
    if (row.waybillNumber.trim()) {
      seenWaybillsInBatch.add(row.waybillNumber.trim());
    }
    if (status !== "duplicate") {
      const fp = buildDeliveryTripFingerprint(row);
      if (fp) seenTripFingerprintsInBatch.add(fp);
    }
  }

  const readyCount = rows.filter((r) => r.status === "ready").length;
  const duplicateCount = rows.filter((r) => r.status === "duplicate").length;
  const attentionCount = rows.filter((r) => r.status === "needs_attention").length;
  const ownedCount = rows.filter((r) => r.truckOwnership === "Owned").length;
  const subconCount = rows.filter((r) => r.truckOwnership === "Subcontracted").length;
  const newTrucksToCreate = rows.filter((r) => r.isNewTruck).length;
  const existingTrucksMatched = rows.length - newTrucksToCreate;
  const newCrewToCreate = rows.filter((r) => r.isNewDriver || r.isNewHelper).length;
  const existingCrewMatched = rows.length - newCrewToCreate;
  const autoCompletedCount = rows.filter((r) => r.status === "ready" && r.expectedCompletionStatus === "Completed").length;
  const incompleteCount = rows.filter((r) => r.expectedCompletionStatus === "Incomplete").length;

  return {
    rows,
    totalRawRows: lines.length,
    totalGroupedDeliveries: rows.length,
    readyCount,
    attentionCount,
    duplicateCount,
    ownedCount,
    subconCount,
    existingTrucksMatched,
    newTrucksToCreate,
    existingCrewMatched,
    newCrewToCreate,
    autoCompletedCount,
    incompleteCount,
    errors: [],
  };
}

/**
 * Parses and validates an entire CSV/TSV spreadsheet into StagedDeliveryRows.
 */
export function parseDeliveryImport(
  text: string,
  existingWaybills?: Set<string>,
  existingTripFingerprints?: Map<string, string>,
  registeredTrucks?: readonly FleetTruck[],
): ImportParseResult {
  const table = parseDelimitedText(text);
  if (table.length === 0) {
    return {
      rows: [],
      totalRawRows: 0,
      totalGroupedDeliveries: 0,
      readyCount: 0,
      attentionCount: 0,
      duplicateCount: 0,
      ownedCount: 0,
      subconCount: 0,
      existingTrucksMatched: 0,
      newTrucksToCreate: 0,
      existingCrewMatched: 0,
      newCrewToCreate: 0,
      autoCompletedCount: 0,
      incompleteCount: 0,
      errors: ["File contains no data rows."],
    };
  }

  const dtrResult = parseDailyTripReportTable(table, existingWaybills);
  if (dtrResult && dtrResult.rows.length > 0) {
    return dtrResult;
  }

  return parseDeliveryImportFromTable(table, existingWaybills, existingTripFingerprints, registeredTrucks);
}

export function parseExcelSerialDate(serial: unknown): string {
  if (serial == null) return "";
  if (typeof serial === "number" && serial > 20000 && serial < 60000) {
    const utc_days = Math.floor(serial - 25569);
    const utc_value = utc_days * 86400;
    const date_info = new Date(utc_value * 1000);
    const year = date_info.getUTCFullYear();
    const month = String(date_info.getUTCMonth() + 1).padStart(2, "0");
    const day = String(date_info.getUTCDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  const str = String(serial).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const num = Number(str);
  if (!Number.isNaN(num) && num > 20000 && num < 60000) {
    return parseExcelSerialDate(num);
  }
  return "";
}

export function parseDateFromTitle(title: string): string {
  if (!title) return "";
  const match = title.match(/([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})/);
  if (match) {
    const months: Record<string, string> = {
      january: "01", february: "02", march: "03", april: "04", may: "05", june: "06",
      july: "07", august: "08", september: "09", october: "10", november: "11", december: "12",
      jan: "01", feb: "02", mar: "03", apr: "04", jun: "06", jul: "07", aug: "08", sep: "09", sept: "09", oct: "10", nov: "11", dec: "12",
    };
    const m = months[match[1].toLowerCase()];
    if (m) {
      const d = match[2].padStart(2, "0");
      const y = match[3];
      return `${y}-${m}-${d}`;
    }
  }
  return "";
}

/**
 * Parses a 2D array of rows formatted as a Daily Trip Report (or multiple daily blocks).
 * Handles multi-day reports, client carry-down, sub-headers, store drop-off splitting,
 * toll plaza breakdowns, auto-generated waybills when empty, and numeric conversions.
 */
export function parseDailyTripReportTable(
  rawRows: unknown[][],
  existingWaybills?: Set<string>,
  seenWaybillsInBatch = new Set<string>(),
  baseRowOffset = 0,
  existingTripFingerprints?: Map<string, string>,
  seenTripFingerprintsInBatch = new Set<string>(),
  registeredTrucks?: readonly FleetTruck[],
  worksheet?: XLSX.WorkSheet,
): ImportParseResult | null {
  if (rawRows.length < 3) return null;

  // Check if this sheet/table has DTR markers
  let hasDtrMarker = false;
  for (let r = 0; r < Math.min(25, rawRows.length); r++) {
    const row = rawRows[r];
    if (!Array.isArray(row)) continue;
    const str = row.map((c) => String(c ?? "")).join(" ").toUpperCase();
    if (
      str.includes("DAILY TRIP REPORT") ||
      str.includes("REDEEMED ROUTE") ||
      (str.includes("TOTAL EXPENSE") && str.includes("NET INCOME"))
    ) {
      hasDtrMarker = true;
      break;
    }
  }

  if (!hasDtrMarker) return null;

  const stagedRows: StagedDeliveryRow[] = [];
  let totalRawRows = baseRowOffset;
  let sectionDate = "";
  let clientCarry = "";

  let wbCol = -1;
  let clientCol = -1;
  let plateCol = -1;
  let dateCol = -1;
  let tempCol = -1;
  let originCol = -1;
  let storeCol = -1;
  let tollCol = -1;
  let otherCol = -1;
  let feeCol = -1;
  let dieselCol = -1;
  let totalExpCol = -1;
  let truckTypeCol = -1;
  let ownershipCol = -1;
  let rateCol = -1;
  let fuelRateCol = -1;
  let kmCol = -1;
  let driverAllowCol = 13;
  let driverRateCol = 14;
  let helperAllowCol = 15;
  let helperRateCol = 16;
  let driverNameCol = -1;
  let helperNameCol = -1;

  function updateHeaderIndices(header: string[], nextRow?: unknown[]) {
    wbCol = header.findIndex((h) => h.includes("WAYBILL"));
    clientCol = header.findIndex((h) => h.includes("CLIENT"));
    plateCol = header.findIndex((h) => h.includes("PLATE"));
    dateCol = header.findIndex((h) => h === "DATE" || h.includes("DATE"));
    tempCol = header.findIndex((h) => h.includes("TEMP"));
    originCol = header.findIndex((h) => h.includes("ORIGIN"));
    storeCol = header.findIndex((h) => h.includes("STORE"));
    tollCol = header.findIndex((h) => h.includes("TOLL GATE") || h === "TOLLS");
    otherCol = header.findIndex((h) => h.includes("OTHER"));
    feeCol = header.findIndex((h) => h.includes("ENTRY"));
    dieselCol = header.findIndex((h) => h.includes("DIESEL"));
    totalExpCol = header.findIndex((h) => h.includes("TOTAL EXPENSE"));
    truckTypeCol = header.findIndex((h) => h.includes("TRUCK TYPE") || h === "TYPE");
    ownershipCol = header.findIndex(
      (h) =>
        h.includes("OWNERSHIP") ||
        h.includes("FLEET TYPE") ||
        h === "SUBCON" ||
        h.includes("TRUCKER"),
    );
    rateCol = header.findIndex(
      (h) =>
        h === "RATE" ||
        h === "DELIVERY RATE" ||
        (h.includes("RATE") && !h.includes("FUEL") && !h.includes("DRIVER") && !h.includes("HELPER") && !h.includes("DAILY")),
    );
    fuelRateCol = header.findIndex((h) => h.includes("FUEL"));
    kmCol = header.findIndex((h) => h.includes("KM"));

    // DRIVER and HELPER each appear up to twice: once as the name column and once as a
    // group label spanning ALLOWANCE and DAILY RATE on the row below. Tell them apart by
    // what sits underneath, instead of by fixed positions (sheets with and without a
    // WAYBILL or name column put them in different places).
    driverNameCol = -1;
    helperNameCol = -1;
    const subHeader = Array.isArray(nextRow)
      ? nextRow.map((c) => String(c ?? "").toUpperCase().replace(/\s+/g, " ").trim())
      : [];
    const assignCrewColumns = (label: "DRIVER" | "HELPER") => {
      header.forEach((h, idx) => {
        if (!(h === label || h === `${label} NAME` || h === `${label}S`)) return;
        const below = [subHeader[idx] ?? "", subHeader[idx + 1] ?? ""];
        const allowOffset = below.findIndex((c) => c.includes("ALLOWANCE"));
        const rateOffset = below.findIndex((c) => c.includes("RATE"));
        if (allowOffset >= 0 || rateOffset >= 0) {
          const allowCol = allowOffset >= 0 ? idx + allowOffset : -1;
          const payRateCol = rateOffset >= 0 ? idx + rateOffset : -1;
          if (label === "DRIVER") {
            driverAllowCol = allowCol;
            driverRateCol = payRateCol;
          } else {
            helperAllowCol = allowCol;
            helperRateCol = payRateCol;
          }
        } else if (label === "DRIVER") {
          driverNameCol = idx;
        } else {
          helperNameCol = idx;
        }
      });
    };
    assignCrewColumns("DRIVER");
    assignCrewColumns("HELPER");
  }

  const fleetTrucks = registeredTrucks && registeredTrucks.length > 0 ? registeredTrucks : getFleetTrucks();

  for (let r = 0; r < rawRows.length; r++) {
    const row = rawRows[r];
    if (!Array.isArray(row) || row.every((c) => String(c ?? "").trim().length === 0)) continue;

    const rowText = row.map((c) => String(c ?? "")).join(" ").toUpperCase().replace(/\s+/g, " ");

    if (rowText.includes("DAILY TRIP REPORT")) {
      const parsedDate = parseDateFromTitle(rowText);
      if (parsedDate) sectionDate = parsedDate;
      clientCarry = ""; // reset client carry across sections
      continue;
    }

    // The header row names the plate column plus a client, store or waybill column.
    // Some sheets have no WAYBILL column at all.
    if (
      rowText.includes("PLATE") &&
      (rowText.includes("CLIENT") || rowText.includes("STORE") || rowText.includes("WAYBILL"))
    ) {
      const header = row.map((c) => String(c ?? "").toUpperCase().replace(/\s+/g, " ").trim());
      updateHeaderIndices(header, rawRows[r + 1]);
      continue;
    }

    if (rowText.includes("ALLOWANCE") && rowText.includes("DAILY RATE")) {
      continue; // skip sub-header row
    }

    if (rowText.includes("TOTAL") || rowText.includes("REDEEMED ROUTE LOGSITICS") || rowText.includes("TOLL GATES")) {
      continue; // skip summary and header rows
    }

    const rawWb = wbCol >= 0 ? String(row[wbCol] ?? "").trim() : "";
    const plate = plateCol >= 0 ? normalizePlateNumber(String(row[plateCol] ?? "")) : "";

    // Data rows must have at least a plate or a waybill
    if (!plate && !rawWb) continue;
    if (plate.includes("ODOMETER") || plate.includes("ODOMITER") || rowText.includes("ODOMETER") || rowText.includes("ODOMITER")) {
      continue;
    }

    const rawClient = clientCol >= 0 ? String(row[clientCol] ?? "").trim() : "";
    if (rawClient) clientCarry = rawClient;

    const rawDate = dateCol >= 0 ? row[dateCol] : "";
    let parsedDate = parseExcelSerialDate(rawDate);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(parsedDate)) {
      parsedDate = normalizeDate(String(rawDate ?? ""));
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(parsedDate)) {
      parsedDate = sectionDate || new Date().toISOString().slice(0, 10);
    }

    const effectiveWb = rawWb;

    let rawTemp = tempCol >= 0 ? String(row[tempCol] ?? "").trim() : "";
    let rawTypeCell = truckTypeCol >= 0 ? String(row[truckTypeCol] ?? "").trim() : "";
    // Some sheets have the TRUCK TYPE and TRUCK TEMP values in each other's column.
    if (TRUCK_TYPE_LIKE.test(rawTemp) && (!rawTypeCell || TEMPERATURE_LIKE.test(rawTypeCell))) {
      [rawTemp, rawTypeCell] = [rawTypeCell, rawTemp];
    }
    const temp = rawTemp ? normalizeTemperature(rawTemp) : ("" as TruckTemperature);
    const origin = originCol >= 0 ? String(row[originCol] ?? "").trim() || "Central Depot" : "Central Depot";
    const distance = kmCol >= 0 ? cleanNumeric(row[kmCol]) ?? 50 : 50;
    const fuelRate = fuelRateCol >= 0 ? cleanNumeric(row[fuelRateCol]) ?? 85.0 : 85.0;

    const revenue = rateCol >= 0 ? cleanNumeric(row[rateCol]) ?? 0 : 0;
    const diesel = dieselCol >= 0 ? cleanAmount(row[dieselCol]) : null;
    let tolls = tollCol >= 0 ? cleanAmount(row[tollCol], { noteMeansZero: true }) : null;
    const rawOtherText = otherCol >= 0 ? String(row[otherCol] ?? "").trim() : "";
    let other = otherCol >= 0 ? cleanAmount(row[otherCol], { noteMeansZero: true }) : null;
    let overallEntryFee = feeCol >= 0 ? cleanAmount(row[feeCol], { noteMeansZero: true }) : null;
    const isSecondTrip =
      /\b(2nd|second)\s*trip\b/i.test(rawOtherText) || /\b2nd\s*trip\b/i.test(rowText);
    // A "2ND TRIP" note is usually one merged cell across TOLL GATE, OTHER EXPENSES and
    // ENTRY FEES; the cells it covers read as blank. Those costs were charged on the
    // first trip, so they are zero here rather than unknown.
    const secondTripNoteInCosts = [tollCol, otherCol, feeCol].some(
      (col) => col >= 0 && SECOND_TRIP_NOTE.test(String(row[col] ?? "")),
    );
    if (secondTripNoteInCosts) {
      tolls ??= 0;
      other ??= 0;
      overallEntryFee ??= 0;
    }

    const drvAllow = driverAllowCol >= 0 ? cleanAmount(row[driverAllowCol]) : null;
    const drvRate = driverRateCol >= 0 ? cleanAmount(row[driverRateCol]) : null;
    const hlpAllow = helperAllowCol >= 0 ? cleanAmount(row[helperAllowCol]) : null;
    const hlpRate = helperRateCol >= 0 ? cleanAmount(row[helperRateCol]) : null;
    const sheetDriverName = driverNameCol >= 0 ? cleanCrewName(row[driverNameCol]) : "";
    const sheetHelperNames = helperNameCol >= 0 ? splitCrewNames(row[helperNameCol]) : [];

    // Toll Plaza Breakdown notes from columns after KM
    const tollStartCol = Math.max(kmCol + 1, 23);
    const tollPlazaNotes: string[] = [];
    for (let c = tollStartCol; c < row.length; c++) {
      const val = String(row[c] ?? "").trim();
      if (val) {
        tollPlazaNotes.push(val.replace(/\n+/g, " "));
      }
    }
    const tollGateBreakdown = tollPlazaNotes.join(", ");

    // Split store drop-offs by newline or slash
    const rawStores = storeCol >= 0 ? String(row[storeCol] ?? "").trim() : "";
    const storeNames = rawStores
      ? rawStores.split(/[\n/]/).map((s) => s.trim()).filter(Boolean)
      : [];
    const dropoffs: StagedDropoff[] = (storeNames.length > 0 ? storeNames : ["Main Store"]).map((storeName) => ({
      storeName,
      destinationArea: "Metro Manila",
      dropoffCount: 1,
      entryFee: null,
    }));

    const totalExpVal = totalExpCol >= 0 ? cleanNumeric(row[totalExpCol]) : null;
    const truckType = normalizeTruckType(truckTypeCol >= 0 ? rawTypeCell : undefined);

    const rawOwnership = ownershipCol >= 0 ? String(row[ownershipCol] ?? "").trim() : "";
    const rawTruckType = rawTypeCell;
    const plateCellAddress =
      worksheet && plateCol >= 0 ? XLSX.utils.encode_cell({ r, c: plateCol }) : null;
    const plateHighlight =
      plateCellAddress && worksheet ? detectExcelCellHighlight(worksheet[plateCellAddress]) : "none";

    let truckOwnership: "Owned" | "Subcontracted" = "Owned";
    let ownershipSource: StagedDeliveryRow["ownershipSource"] = "uncertain";
    let ownershipUncertain = false;

    const regTruck = fleetTrucks.find((t) => normalizePlateNumber(t.plateNumber) === plate);
    if (regTruck) {
      truckOwnership = regTruck.ownershipType;
      ownershipSource = "registered";
    } else if (plateHighlight === "yellow") {
      truckOwnership = "Owned";
      ownershipSource = "highlight_yellow";
    } else if (plateHighlight === "blue") {
      truckOwnership = "Subcontracted";
      ownershipSource = "highlight_blue";
    } else if (rawOwnership.toLowerCase().includes("sub")) {
      truckOwnership = "Subcontracted";
      ownershipSource = "label";
    } else if (rawOwnership.toLowerCase().includes("own")) {
      truckOwnership = "Owned";
      ownershipSource = "label";
    } else if (
      rawTruckType.toLowerCase().includes("sub") ||
      plate.includes("SUBCON") ||
      plate.startsWith("SUB-")
    ) {
      truckOwnership = "Subcontracted";
      ownershipSource = "context";
    } else if (
      ((totalExpVal != null && totalExpVal > 0) || (other != null && other > 0)) &&
      !diesel &&
      !drvRate &&
      !hlpRate
    ) {
      truckOwnership = "Subcontracted";
      ownershipSource = "context";
    } else if (
      (diesel != null && diesel > 0) ||
      (drvRate != null && drvRate > 0) ||
      (hlpRate != null && hlpRate > 0)
    ) {
      truckOwnership = "Owned";
      ownershipSource = "context";
    } else {
      // SRS v2.1 FR-016: an unregistered plate with no ownership evidence is
      // auto-registered as Subcontracted by default (editable in the review step).
      truckOwnership = "Subcontracted";
      ownershipSource = "default";
    }

    const tempCheck = classifyTruckTemperature(rawTemp);
    const establishedCapability =
      regTruck?.storageCapability === "Freezer" ||
      regTruck?.storageCapability === "Chilled" ||
      regTruck?.storageCapability === "Dry"
        ? regTruck.storageCapability
        : null;
    const storageClassification = establishedCapability ?? tempCheck.classification;
    const temperatureUncertain = !establishedCapability && tempCheck.classification === "Unknown";

    const totalExpenses = truckOwnership === "Subcontracted"
      ? (totalExpVal ?? other ?? 0)
      : (totalExpVal ?? ((diesel ?? 0) + (tolls ?? 0) + (drvRate ?? 0) + (drvAllow ?? 0) + (hlpRate ?? 0) + (hlpAllow ?? 0) + (other ?? 0) + (overallEntryFee ?? 0)));

    totalRawRows++;

    const stagedRow: StagedDeliveryRow = {
      id: `dtr-${totalRawRows}-${Date.now().toString(36)}`,
      rowNumber: totalRawRows,
      waybillNumber: effectiveWb,
      deliveryDate: parsedDate,
      clientName: clientCarry || "Unknown Client",
      plateNumber: plate,
      truckType,
      truckOwnership,
      truckTemperature: (temp || "Unknown") as TruckTemperature,
      storageClassification: storageClassification as TruckStorageClassification,
      ownershipSource,
      ownershipUncertain,
      temperatureUncertain,
      isNewTruck: !regTruck,
      isSecondTrip,
      tripNumber: isSecondTrip ? 2 : 1,
      notes: isSecondTrip ? "2nd Trip" : null,
      origin,
      distanceKm: distance,
      fuelRate,
      deliveryRate: revenue,
      totalExpenses,
      dieselExpenses: truckOwnership === "Subcontracted" ? null : diesel,
      tollGateExpenses: truckOwnership === "Subcontracted" ? null : tolls,
      tollGateBreakdown,
      driverDailyRate: truckOwnership === "Subcontracted" ? null : drvRate,
      driverAllowance: truckOwnership === "Subcontracted" ? null : drvAllow,
      driverName: sheetDriverName || regTruck?.driverName || "Unknown Driver",
      helperDailyRate: truckOwnership === "Subcontracted" ? null : hlpRate,
      helperAllowance: truckOwnership === "Subcontracted" ? null : hlpAllow,
      helperName: sheetHelperNames[0] || regTruck?.helperName || "Unknown Helper",
      helper2Name: sheetHelperNames[1] ?? null,
      otherExpenses: other,
      entryFees: overallEntryFee,
      dropoffs,
      status: "ready",
      issues: [],
    };

    const validation = validateStagedRow(
      stagedRow,
      existingWaybills,
      seenWaybillsInBatch,
      existingTripFingerprints,
      seenTripFingerprintsInBatch,
    );
    stagedRow.status = validation.status;
    stagedRow.issues = validation.issues;
    stagedRow.expectedCompletionStatus = validation.expectedCompletionStatus;

    if (effectiveWb) seenWaybillsInBatch.add(effectiveWb);
    if (validation.status !== "duplicate") {
      const fp = buildDeliveryTripFingerprint(stagedRow);
      if (fp) seenTripFingerprintsInBatch.add(fp);
    }
    stagedRows.push(stagedRow);
  }

  if (stagedRows.length === 0) return null;

  const readyCount = stagedRows.filter((r) => r.status === "ready").length;
  const duplicateCount = stagedRows.filter((r) => r.status === "duplicate").length;
  const attentionCount = stagedRows.filter((r) => r.status === "needs_attention").length;
  const ownedCount = stagedRows.filter((r) => r.truckOwnership === "Owned").length;
  const subconCount = stagedRows.filter((r) => r.truckOwnership === "Subcontracted").length;
  const newTrucksToCreate = stagedRows.filter((r) => r.isNewTruck).length;
  const existingTrucksMatched = stagedRows.length - newTrucksToCreate;
  const newCrewToCreate = stagedRows.filter((r) => r.isNewDriver || r.isNewHelper).length;
  const existingCrewMatched = stagedRows.length - newCrewToCreate;
  const autoCompletedCount = stagedRows.filter((r) => r.status === "ready" && r.expectedCompletionStatus === "Completed").length;
  const incompleteCount = stagedRows.filter((r) => r.expectedCompletionStatus === "Incomplete").length;

  return {
    rows: stagedRows,
    totalRawRows,
    totalGroupedDeliveries: stagedRows.length,
    readyCount,
    attentionCount,
    duplicateCount,
    ownedCount,
    subconCount,
    existingTrucksMatched,
    newTrucksToCreate,
    existingCrewMatched,
    newCrewToCreate,
    autoCompletedCount,
    incompleteCount,
    errors: [],
  };
}

/**
 * Parses a Daily Trip Report formatted Excel workbook.
 * Supports multi-sheet daily blocks, client carry-over, store splitting on \n or /,
 * overall trip entry fees (Col M/13), toll plaza breakdowns, and flagging missing waybills.
 */
export function parseDailyTripReportWorkbook(
  workbook: XLSX.WorkBook,
  existingWaybills?: Set<string>,
  existingTripFingerprints?: Map<string, string>,
  registeredTrucks?: readonly FleetTruck[],
): ImportParseResult | null {
  const stagedRows: StagedDeliveryRow[] = [];
  const seenWaybillsInBatch = new Set<string>();
  const seenTripFingerprintsInBatch = new Set<string>();
  let totalRawRows = 0;
  let isDtrLayout = false;

  for (const sheetName of workbook.SheetNames) {
    if (/template|truck condition|number of trips/i.test(sheetName)) continue;
    const worksheet = workbook.Sheets[sheetName];
    if (!worksheet) continue;

    const rawRows = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
      header: 1,
      defval: "",
      raw: false,
    });
    if (rawRows.length < 3) continue;

    const sheetResult = parseDailyTripReportTable(
      rawRows,
      existingWaybills,
      seenWaybillsInBatch,
      totalRawRows,
      existingTripFingerprints,
      seenTripFingerprintsInBatch,
      registeredTrucks,
      worksheet,
    );

    if (sheetResult && sheetResult.rows.length > 0) {
      isDtrLayout = true;
      totalRawRows += sheetResult.rows.length;
      for (const r of sheetResult.rows) {
        stagedRows.push(r);
        seenWaybillsInBatch.add(r.waybillNumber);
      }
    }
  }

  if (!isDtrLayout || stagedRows.length === 0) return null;

  const readyCount = stagedRows.filter((r) => r.status === "ready").length;
  const duplicateCount = stagedRows.filter((r) => r.status === "duplicate").length;
  const attentionCount = stagedRows.filter((r) => r.status === "needs_attention").length;
  const ownedCount = stagedRows.filter((r) => r.truckOwnership === "Owned").length;
  const subconCount = stagedRows.filter((r) => r.truckOwnership === "Subcontracted").length;
  const newTrucksToCreate = stagedRows.filter((r) => r.isNewTruck).length;
  const existingTrucksMatched = stagedRows.length - newTrucksToCreate;
  const newCrewToCreate = stagedRows.filter((r) => r.isNewDriver || r.isNewHelper).length;
  const existingCrewMatched = stagedRows.length - newCrewToCreate;
  const autoCompletedCount = stagedRows.filter((r) => r.status === "ready" && r.expectedCompletionStatus === "Completed").length;
  const incompleteCount = stagedRows.filter((r) => r.expectedCompletionStatus === "Incomplete").length;

  return {
    rows: stagedRows,
    totalRawRows,
    totalGroupedDeliveries: stagedRows.length,
    readyCount,
    attentionCount,
    duplicateCount,
    ownedCount,
    subconCount,
    existingTrucksMatched,
    newTrucksToCreate,
    existingCrewMatched,
    newCrewToCreate,
    autoCompletedCount,
    incompleteCount,
    errors: [],
  };
}

/**
 * Parses binary Excel .xlsx or .xls buffer into a 2D string array.
 */
export function parseXlsxToTable(data: ArrayBuffer | Uint8Array): string[][] {
  try {
    const workbook = XLSX.read(data, { type: "array", cellDates: true, cellStyles: true });
    const sheetName =
      workbook.SheetNames.find((s) => /deliver|trip|dtr|sheet1/i.test(s)) ||
      workbook.SheetNames[0];
    if (!sheetName) return [];
    const worksheet = workbook.Sheets[sheetName];
    if (!worksheet) return [];

    const rawRows = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
      header: 1,
      defval: "",
      raw: false,
      dateNF: "yyyy-mm-dd",
    });

    return rawRows
      .map((row) =>
        Array.isArray(row)
          ? row.map((cell) => {
              if (cell instanceof Date) {
                return cell.toISOString().slice(0, 10);
              }
              return String(cell ?? "").trim();
            })
          : [],
      )
      .filter((row) => row.some((c) => c.length > 0));
  } catch {
    return [];
  }
}

/**
 * Parses and validates an Excel (.xlsx / .xls) buffer into StagedDeliveryRows.
 */
export function parseXlsxDeliveryImport(
  data: ArrayBuffer | Uint8Array,
  existingWaybills?: Set<string>,
  existingTripFingerprints?: Map<string, string>,
  registeredTrucks?: readonly FleetTruck[],
): ImportParseResult {
  try {
    const workbook = XLSX.read(data, { type: "array", cellDates: true, cellStyles: true });
    const dtrResult = parseDailyTripReportWorkbook(workbook, existingWaybills, existingTripFingerprints, registeredTrucks);
    if (dtrResult && dtrResult.rows.length > 0) {
      return dtrResult;
    }
  } catch {
    // Proceed to standard fallback table parsing
  }

  const table = parseXlsxToTable(data);
  if (table.length === 0) {
    return {
      rows: [],
      totalRawRows: 0,
      totalGroupedDeliveries: 0,
      readyCount: 0,
      attentionCount: 0,
      duplicateCount: 0,
      ownedCount: 0,
      subconCount: 0,
      existingTrucksMatched: 0,
      newTrucksToCreate: 0,
      existingCrewMatched: 0,
      newCrewToCreate: 0,
      autoCompletedCount: 0,
      incompleteCount: 0,
      errors: [
        "Unable to read Excel file (.xlsx). Please ensure the spreadsheet has at least one sheet with valid column headers.",
      ],
    };
  }
  return parseDeliveryImportFromTable(table, existingWaybills, existingTripFingerprints, registeredTrucks);
}

/**
 * Generates sample Excel .xlsx binary workbook data.
 */
export function generateSampleXlsx(): Uint8Array {
  const sampleCsv = generateSampleCsv();
  const rows = parseDelimitedText(sampleCsv);
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, "Deliveries");
  const wbOut = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  return new Uint8Array(wbOut);
}

/**
 * Generates sample CSV data for download or preview demo.
 */
export function generateSampleCsv(): string {
  return [
    "Delivery Date,Waybill Number,Client Name,Truck Plate,Temperature,Origin,Distance Km,Fuel Rate,Delivery Rate,Diesel,Tolls,Driver Rate,Driver Allowance,Driver Name,Helper Rate,Helper Allowance,Helper Name,Store Name,Destination Area,Entry Fee",
    "2026-11-01,WB-2611-9001,Landers,NGS 4281,-18°C,Marilao Depot,85,85.5,23000,3800,950,950,300,Carlos Mendoza,700,200,Ira Santos,Landers Balintawak,Quezon City,150",
    "2026-11-01,WB-2611-9002,Manila Comisario Central Inc. (MCCI),NFO 8324,4°C,FTI Taguig Hub,110,84.0,26500,4200,1200,1000,350,Nico Serrano,750,250,Paolo Reyes,MCCI Alabang Center,Muntinlupa,0",
    "2026-11-02,WB-2611-9003,Vanguard,CBC 5519,20°C,North Harbor Terminal,65,86.5,19500,2900,450,900,250,Carlos Mendoza,650,200,Ira Santos,Vanguard Pasig Hub,Pasig City,100",
    "2026-11-02,WB-2611-9004,Puregold Price Club Inc.,DAA 7310,4°C,Meycauayan Depot,78,84.5,18800,3180,840,950,300,Nico Serrano,700,200,Paolo Reyes,Puregold North Harbor,Manila,120",
    "2026-11-03,WB-2611-9005,Jollibee Foods Corp. (Commissary),CBZ 1187,-18°C,Santa Rosa Cold Storage,94,85.5,24500,4120,1180,950,300,Carlos Mendoza,700,200,Ira Santos,Jollibee Laguna Commissary,Santa Rosa,0",
  ].join("\n");
}

/**
 * Generates an export report detailing imported, duplicate, and failed rows.
 */
export function generateImportErrorReport(
  rows: StagedDeliveryRow[],
  duplicatesOrResult:
    | string[]
    | {
        batchName?: string;
        duplicateWaybills?: string[];
        errors?: Array<{ waybill: string; reason: string }>;
        [key: string]: unknown;
      },
  serverErrors?: Array<{ waybill: string; reason: string }>,
): string {
  const duplicateWaybills: string[] = Array.isArray(duplicatesOrResult)
    ? duplicatesOrResult
    : duplicatesOrResult?.duplicateWaybills ?? [];
  const errors = Array.isArray(duplicatesOrResult)
    ? serverErrors ?? []
    : duplicatesOrResult?.errors ?? serverErrors ?? [];

  const lines: string[] = [
    "Waybill Number,Delivery Date,Client,Plate Number,Status,Issues / Details",
  ];

  for (const r of rows) {
    const isDup = duplicateWaybills.includes(r.waybillNumber);
    const serverErr = errors.find((e) => e.waybill === r.waybillNumber);
    let statusText = r.status.toUpperCase();
    let detailText = r.issues.map((i) => `${i.field}: ${i.message}`).join("; ");

    if (serverErr) {
      statusText = "SERVER_ERROR";
      detailText = serverErr.reason;
    } else if (isDup) {
      statusText = "DUPLICATE_SKIPPED";
      detailText = "Waybill already exists in RouteX database.";
    }

    lines.push(
      `"${r.waybillNumber}","${r.deliveryDate}","${r.clientName}","${r.plateNumber}","${statusText}","${detailText.replace(/"/g, '""')}"`,
    );
  }

  return lines.join("\n");
}
