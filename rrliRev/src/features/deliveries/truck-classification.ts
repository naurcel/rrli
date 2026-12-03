import type * as XLSX from "xlsx";

/**
 * Centralized RouteX Truck Classification Rules
 *
 * Defines the official temperature thresholds for truck storage classification
 * and Excel cell highlight color detection for Owned vs. Subcontracted trucks.
 */

export type TruckStorageClassification = "Freezer" | "Chilled" | "Dry" | "Unknown";

export type TemperatureThresholdRange = {
  classification: Exclude<TruckStorageClassification, "Unknown">;
  minCelsius: number;
  maxCelsius: number;
};

export const TRUCK_TEMPERATURE_THRESHOLDS: readonly TemperatureThresholdRange[] = [
  { classification: "Freezer", minCelsius: -25, maxCelsius: -15 },
  { classification: "Chilled", minCelsius: 0, maxCelsius: 8 },
  { classification: "Dry", minCelsius: 15, maxCelsius: 25 },
] as const;

export type TemperatureClassificationResult = {
  classification: TruckStorageClassification;
  celsius: number | null;
  outOfRange: boolean;
  reason?: string;
};

/**
 * Parses a numeric temperature value in Celsius and classifies it strictly
 * against TRUCK_TEMPERATURE_THRESHOLDS without interpolating between ranges.
 */
export function classifyTruckTemperature(
  temperature?: string | number | null,
): TemperatureClassificationResult {
  if (temperature === null || temperature === undefined) {
    return {
      classification: "Unknown",
      celsius: null,
      outOfRange: false,
      reason: "Missing temperature value.",
    };
  }

  const raw = String(temperature).trim();
  if (!raw) {
    return {
      classification: "Unknown",
      celsius: null,
      outOfRange: false,
      reason: "Missing temperature value.",
    };
  }

  const lower = raw.toLowerCase();
  if (lower === "unknown" || lower === "n/a" || lower === "na" || lower === "-") {
    return {
      classification: "Unknown",
      celsius: null,
      outOfRange: false,
      reason: "Temperature marked as unavailable.",
    };
  }

  // Explicit keyword classifications (when text label is provided instead of numeric °C)
  if (lower === "freezer" || lower === "frozen") {
    return { classification: "Freezer", celsius: null, outOfRange: false };
  }
  if (lower === "chilled" || lower === "chill") {
    return { classification: "Chilled", celsius: null, outOfRange: false };
  }
  if (lower === "dry" || lower === "ambient") {
    return { classification: "Dry", celsius: null, outOfRange: false };
  }

  const match = raw.match(/[+-]?\d+(?:\.\d+)?/);
  if (!match) {
    return {
      classification: "Unknown",
      celsius: null,
      outOfRange: false,
      reason: `Unsupported temperature value "${raw}".`,
    };
  }

  const celsius = Number(match[0]);
  if (!Number.isFinite(celsius)) {
    return {
      classification: "Unknown",
      celsius: null,
      outOfRange: false,
      reason: `Invalid temperature value "${raw}".`,
    };
  }

  for (const rule of TRUCK_TEMPERATURE_THRESHOLDS) {
    if (celsius >= rule.minCelsius && celsius <= rule.maxCelsius) {
      return {
        classification: rule.classification,
        celsius,
        outOfRange: false,
      };
    }
  }

  return {
    classification: "Unknown",
    celsius,
    outOfRange: true,
    reason: `Temperature ${celsius}°C falls outside defined ranges (-25°C to -15°C Freezer, 0°C to 8°C Chilled, 15°C to 25°C Dry).`,
  };
}

export type ExcelHighlightColor = "yellow" | "blue" | "none";

function normalizeHexRgb(rgb: unknown): string | null {
  if (typeof rgb !== "string") return null;
  const clean = rgb.trim().replace(/^#/, "").toUpperCase();
  if (clean.length === 8) return clean.slice(2); // Strip alpha ARGB -> RRGGBB
  if (clean.length === 6) return clean;
  return null;
}

function classifyRgbHex(hex: string): ExcelHighlightColor {
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return "none";
  }

  // Yellow highlights (e.g. #FFFF00, #FFF2CC, #FFE699, #FFD966)
  if (r >= 200 && g >= 180 && b <= 210 && r - b >= 35 && g - b >= 20) {
    return "yellow";
  }

  // Blue highlights (e.g. #00B0F0, #4472C4, #8EA9DB, #BDD7EE, #D9E1F2, #CFE2F3)
  if (b >= 170 && b - r >= 25) {
    return "blue";
  }

  return "none";
}

/**
 * Inspects a SheetJS cell's background fill style to determine whether it is
 * highlighted yellow (Owned) or blue (Subcontracted).
 */
export function detectExcelCellHighlight(
  cell: XLSX.CellObject | undefined,
): ExcelHighlightColor {
  if (!cell || !cell.s || typeof cell.s !== "object") return "none";

  const style = cell.s as {
    patternType?: string;
    fgColor?: { rgb?: string; theme?: number; indexed?: number };
    bgColor?: { rgb?: string; theme?: number; indexed?: number };
    fill?: {
      patternType?: string;
      fgColor?: { rgb?: string; theme?: number; indexed?: number };
      bgColor?: { rgb?: string; theme?: number; indexed?: number };
    };
  };

  if (style.patternType === "none" || style.fill?.patternType === "none") {
    return "none";
  }

  const colorCandidates = [
    style.fgColor,
    style.fill?.fgColor,
    style.bgColor,
    style.fill?.bgColor,
  ];

  for (const color of colorCandidates) {
    if (!color) continue;
    const hex = normalizeHexRgb(color.rgb);
    if (hex) {
      const classified = classifyRgbHex(hex);
      if (classified !== "none") return classified;
    }
    // Standard Office theme fallbacks when RGB is omitted:
    // Theme 4 = Accent 1 (Blue), Theme 8 = Accent 5 (Light Blue)
    if (color.theme === 4 || color.theme === 8) return "blue";
    // Indexed yellow colors in BIFF8/XLSX palette (5 = bright yellow, 13, 43, 51)
    if (color.indexed === 5 || color.indexed === 13 || color.indexed === 43) return "yellow";
    // Indexed blue colors in BIFF8/XLSX palette (4 = blue, 12, 41, 44, 49)
    if (color.indexed === 4 || color.indexed === 12 || color.indexed === 41 || color.indexed === 44) {
      return "blue";
    }
  }

  return "none";
}
