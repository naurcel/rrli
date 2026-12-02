import { isTestRunner } from "../../lib/config/test-mode.ts";

export type FleetCrewMember = {
  id: string;
  employeeCode: string;
  fullName: string;
  assignmentType: "Driver" | "Helper";
  contactNumber?: string | null;
  isActive: boolean;
};

export type FleetDriver = FleetCrewMember;

export const BASE_DRIVERS: readonly FleetCrewMember[] = [];

export const BASE_HELPERS: readonly FleetCrewMember[] = [];

export const dynamicFleetCrew: FleetCrewMember[] = [];
export const dynamicFleetDrivers = dynamicFleetCrew;
const inactiveFleetCrewIds = new Set<string>();
const deletedFleetCrewIds = new Set<string>();
const overriddenFleetCrew = new Map<string, Partial<FleetCrewMember>>();

export function getFleetCrew(): readonly FleetCrewMember[] {
  return [...BASE_DRIVERS, ...BASE_HELPERS, ...dynamicFleetCrew]
    .filter((member) => !deletedFleetCrewIds.has(member.id))
    .map((member) => {
      const overrides = overriddenFleetCrew.get(member.id);
      return {
        ...member,
        ...overrides,
        isActive:
          overrides?.isActive !== undefined
            ? overrides.isActive
            : !inactiveFleetCrewIds.has(member.id) && member.isActive,
      };
    });
}

export function getFleetDrivers(): readonly FleetCrewMember[] {
  return getFleetCrew().filter((member) => member.isActive);
}

export function setFleetCrewActive(
  identifier: string,
  isActive: boolean,
): { ok: true; crewMember: FleetCrewMember } | { ok: false; error: string } {
  const normalized = identifier.trim().toLowerCase();
  const member = getFleetCrew().find(
    (candidate) =>
      candidate.id.toLowerCase() === normalized ||
      candidate.employeeCode.toLowerCase() === normalized,
  );
  if (!member) return { ok: false, error: "CREW_MEMBER_NOT_FOUND" };

  if (isActive) inactiveFleetCrewIds.delete(member.id);
  else inactiveFleetCrewIds.add(member.id);

  const existingOverrides = overriddenFleetCrew.get(member.id) ?? {};
  overriddenFleetCrew.set(member.id, { ...existingOverrides, isActive });

  return { ok: true, crewMember: { ...member, isActive } };
}

export function updateFleetCrewMember(
  id: string,
  updates: {
    fullName?: string;
    assignmentType?: "Driver" | "Helper";
    contactNumber?: string | null;
    isActive?: boolean;
  },
): { ok: true; crewMember: FleetCrewMember } | { ok: false; error: string } {
  const normalized = id.trim().toLowerCase();
  const all = getFleetCrew();
  const existing = all.find((candidate) => candidate.id.toLowerCase() === normalized);
  if (!existing) {
    return { ok: false, error: "CREW_MEMBER_NOT_FOUND" };
  }

  if (updates.fullName !== undefined) {
    const trimmed = updates.fullName.trim();
    if (trimmed.length < 2) {
      return { ok: false, error: "Name must be at least 2 characters." };
    }
    const duplicate = all.some(
      (c) =>
        c.id.toLowerCase() !== normalized &&
        c.fullName.toLowerCase() === trimmed.toLowerCase() &&
        (updates.assignmentType ? c.assignmentType === updates.assignmentType : c.assignmentType === existing.assignmentType),
    );
    if (duplicate) {
      return { ok: false, error: `Crew member "${trimmed}" already exists.` };
    }
  }

  const existingOverrides = overriddenFleetCrew.get(existing.id) ?? {};
  const newOverrides: Partial<FleetCrewMember> = {
    ...existingOverrides,
    ...(updates.fullName !== undefined ? { fullName: updates.fullName.trim() } : {}),
    ...(updates.assignmentType !== undefined ? { assignmentType: updates.assignmentType } : {}),
    ...(updates.contactNumber !== undefined
      ? { contactNumber: updates.contactNumber ? updates.contactNumber.trim() : null }
      : {}),
    ...(updates.isActive !== undefined ? { isActive: updates.isActive } : {}),
  };
  overriddenFleetCrew.set(existing.id, newOverrides);

  const dynamicIndex = dynamicFleetCrew.findIndex((c) => c.id.toLowerCase() === normalized);
  if (dynamicIndex >= 0) {
    dynamicFleetCrew[dynamicIndex] = {
      ...dynamicFleetCrew[dynamicIndex],
      ...newOverrides,
    };
  }

  const updatedMember = getFleetCrew().find((c) => c.id.toLowerCase() === normalized)!;
  return { ok: true, crewMember: updatedMember };
}

export function deleteFleetCrewMember(id: string): { ok: true } | { ok: false; error: string } {
  const normalized = id.trim().toLowerCase();
  const all = getFleetCrew();
  const existing = all.find((candidate) => candidate.id.toLowerCase() === normalized);
  if (!existing) {
    return { ok: false, error: "CREW_MEMBER_NOT_FOUND" };
  }

  deletedFleetCrewIds.add(existing.id);
  const dynamicIndex = dynamicFleetCrew.findIndex((c) => c.id.toLowerCase() === normalized);
  if (dynamicIndex >= 0) {
    dynamicFleetCrew.splice(dynamicIndex, 1);
  }

  return { ok: true };
}

export function registerFleetCrewMember(input: {
  fullName: string;
  assignmentType?: "Driver" | "Helper";
  employeeCode?: string | null;
  contactNumber?: string | null;
}): { ok: true; driver: FleetCrewMember; crewMember: FleetCrewMember } | { ok: false; error: string } {
  const normalizedName = input.fullName.trim();
  const role: "Driver" | "Helper" = input.assignmentType === "Helper" ? "Helper" : "Driver";

  if (normalizedName.length < 2) {
    return { ok: false, error: `${role} name must be at least 2 characters.` };
  }

  const allCrew = getFleetCrew();
  const existing = allCrew.some(
    (d) => d.fullName.toLowerCase() === normalizedName.toLowerCase(),
  );
  if (existing) {
    return { ok: false, error: `${role} "${normalizedName}" already exists.` };
  }

  const prefix = role === "Helper" ? "HLP" : "DRV";
  const existingWithRole = allCrew.filter((c) => c.assignmentType === role);
  const count = existingWithRole.length + 1;
  const employeeCode =
    input.employeeCode?.trim().toUpperCase() ||
    `${prefix}-${String(count).padStart(2, "0")}`;

  const registered: FleetCrewMember = {
    id: `30000000-0000-4000-8000-${String(allCrew.length + 1).padStart(12, "0")}`,
    employeeCode,
    fullName: normalizedName,
    assignmentType: role,
    contactNumber: input.contactNumber?.trim() || null,
    isActive: true,
  };

  dynamicFleetCrew.push(registered);
  return { ok: true, driver: registered, crewMember: registered };
}

export const registerFleetDriver = registerFleetCrewMember;

export function resetDynamicFleetDrivers(): void {
  dynamicFleetCrew.length = 0;
  inactiveFleetCrewIds.clear();
  deletedFleetCrewIds.clear();
  overriddenFleetCrew.clear();
}
export const resetDynamicFleetCrew = resetDynamicFleetDrivers;

/**
 * Unambiguous crew label formatting helper.
 * Displays unique employee code, full name, and primary assignment role.
 * e.g. "Mateo Dela Vega [DRV-01 • Driver]"
 */
export function formatCrewMemberOptionLabel(member: FleetCrewMember, servingAs?: "Driver" | "Helper"): string {
  const roleText = servingAs && servingAs !== member.assignmentType
    ? `${member.assignmentType} (as ${servingAs})`
    : member.assignmentType;
  return `${member.fullName} [${member.employeeCode} • ${roleText}]`;
}

/**
 * Checks whether an employee is currently active and can be assigned to new deliveries.
 */
export function isCrewMemberEligibleForNewDelivery(
  nameOrCode: string,
): { ok: true; member?: FleetCrewMember } | { ok: false; message: string } {
  const clean = nameOrCode.trim().toLowerCase();
  if (!clean || clean.includes("unknown")) return { ok: true };
  const all = getFleetCrew();
  const matched = all.find(
    (c) =>
      c.fullName.toLowerCase() === clean ||
      c.employeeCode.toLowerCase() === clean ||
      c.id.toLowerCase() === clean,
  );
  if (matched && !matched.isActive) {
    return {
      ok: false,
      message: `Crew member "${matched.fullName}" (${matched.employeeCode}) is inactive/removed and cannot be assigned to new deliveries.`,
    };
  }
  return { ok: true, member: matched };
}

/**
 * Checks for crew double-booking on the same delivery date.
 * An employee cannot be assigned to multiple trips on the same date.
 */
export function checkCrewDateAvailability(input: {
  employeeName: string;
  deliveryDate: string;
  currentWaybillOrId?: string;
  deliveries: Array<{
    id?: string;
    waybillNumber?: string;
    deliveryDate: string;
    driverName?: string | null;
    helperName?: string | null;
  }>;
}): { ok: true } | { ok: false; message: string } {
  const cleanTarget = input.employeeName.trim().toLowerCase();
  if (!cleanTarget || cleanTarget.includes("unknown")) return { ok: true };

  for (const del of input.deliveries) {
    if (del.deliveryDate !== input.deliveryDate) continue;
    const cleanCurrent = (input.currentWaybillOrId ?? "").replace(/^#/, "").trim().toLowerCase();
    const cleanDelId = (del.id ?? "").toLowerCase();
    const cleanDelWb = (del.waybillNumber ?? "").replace(/^#/, "").trim().toLowerCase();
    if (
      cleanCurrent &&
      (cleanDelId === cleanCurrent || cleanDelWb === cleanCurrent)
    ) {
      continue;
    }
    const dName = (del.driverName ?? "").trim().toLowerCase();
    const hNames = (del.helperName ?? "")
      .split(/[,/&]/)
      .map((n) => n.trim().toLowerCase())
      .filter(Boolean);

    const isAssigned = dName === cleanTarget || hNames.includes(cleanTarget);
    if (isAssigned) {
      const waybill = del.waybillNumber || del.id || "another delivery";
      return {
        ok: false,
        message: `Crew conflict: "${input.employeeName}" is already assigned to delivery ${waybill} on ${input.deliveryDate}. An employee cannot be assigned to multiple trips on the same date.`,
      };
    }
  }
  return { ok: true };
}

/**
 * Validates RRLI crew rules for a single delivery:
 * - Exactly 1 driver is required.
 * - 1 to 2 helpers are required.
 * - The same person cannot be assigned twice within the same delivery.
 * (Assigning the same person to multiple deliveries on the same day is permitted.)
 */
export function validateDeliveryCrewAssignment(input: {
  driverName?: string | null;
  helperName?: string | null;
  helper2Name?: string | null;
  hasSecondHelper?: boolean;
}): { ok: true } | { ok: false; code: "CREW_REQUIRED" | "CREW_DUPLICATE"; message: string } {
  const driver = (input.driverName ?? "").trim();
  if (!driver) {
    return {
      ok: false,
      code: "CREW_REQUIRED",
      message: "Exactly 1 driver is required for each delivery.",
    };
  }

  const helperParts = (input.helperName ?? "")
    .split(/[,/&]/)
    .map((n) => n.trim())
    .filter(Boolean);
  const helper2 = input.hasSecondHelper ? (input.helper2Name ?? "").trim() : "";
  const allHelpers = helper2 ? [...helperParts, helper2] : helperParts;

  if (allHelpers.length === 0) {
    return {
      ok: false,
      code: "CREW_REQUIRED",
      message: "At least 1 helper (1 to 2 helpers) is required for each delivery.",
    };
  }
  if (allHelpers.length > 2) {
    return {
      ok: false,
      code: "CREW_REQUIRED",
      message: "A delivery can have at most 2 helpers.",
    };
  }

  const seen = new Map<string, string>();
  const entries = [
    { role: "Driver", name: driver },
    ...allHelpers.map((name, idx) => ({ role: `Helper ${idx + 1}`, name })),
  ];
  for (const entry of entries) {
    const key = entry.name.toLowerCase();
    const prevRole = seen.get(key);
    if (prevRole) {
      return {
        ok: false,
        code: "CREW_DUPLICATE",
        message: `"${entry.name}" cannot be assigned as both ${prevRole} and ${entry.role} on the same delivery.`,
      };
    }
    seen.set(key, entry.role);
  }

  return { ok: true };
}
