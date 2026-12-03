/**
 * Philippine truck plate numbers (RRLI, SRS DR-002 / TBD-004): three letters and four
 * numbers, written "ABC 1234".
 *
 * Input is normalized first, so "abc1234", "ABC-1234" and "ABC  1234" all become
 * "ABC 1234". Plates registered before this rule (for example "RMF 867") are left as
 * they are; the format is enforced when a plate is added or changed.
 */

export const PLATE_NUMBER_FORMAT_MESSAGE =
  "Plate number must be three letters and four numbers, like ABC 1234.";

const STANDARD_PLATE = /^[A-Z]{3}\d{4}$/;

export function normalizePlateNumber(raw: string | null | undefined): string {
  const upper = String(raw ?? "").toUpperCase().trim();
  const compact = upper.replace(/[^A-Z0-9]/g, "");
  if (STANDARD_PLATE.test(compact)) {
    return `${compact.slice(0, 3)} ${compact.slice(3)}`;
  }
  return upper.replace(/\s+/g, " ");
}

export function isValidPlateNumber(raw: string | null | undefined): boolean {
  return /^[A-Z]{3} \d{4}$/.test(normalizePlateNumber(raw));
}
