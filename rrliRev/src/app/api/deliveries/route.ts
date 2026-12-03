import { NextResponse } from "next/server";
import { isValidPlateNumber, normalizePlateNumber, PLATE_NUMBER_FORMAT_MESSAGE } from "@/features/deliveries/plate-number";
import * as z from "zod";

import { recordAuditEntry } from "@/lib/audit/server-audit-store";

import { parseDeliveryListQuery } from "@/features/deliveries/delivery-query";
import { buildDeliveryTripRecord, type TruckTemperature, type ExpenseResolutionStatus, type SupportingDocumentItem } from "@/features/deliveries/delivery-domain";
import { validateDeliveryDateWindow } from "@/features/deliveries/delivery-recording-policy";
import {
  getMockClients,
  registerMockClient,
  SMALL_MOCK_DATABASE,
} from "@/features/deliveries/small-mock-database";
import {
  correctSmallMockDelivery,
  deleteSmallMockDelivery,
  dynamicMockDeliveries,
  finalizeSmallMockDelivery,
  listSmallMockDeliveryRecords,
  savePersistedMockDeliveries,
} from "@/features/deliveries/small-mock-repository";
import {
  getDeliveryRecordById,
  listDeliveryRecords,
} from "@/features/deliveries/server/delivery-repository";

export const dynamic = "force-dynamic";
import { getFleetTrucks, registerFleetTruck } from "@/features/deliveries/truck-registry";
import {
  isCrewMemberEligibleForNewDelivery,
  registerFleetDriver,
  validateDeliveryCrewAssignment,
} from "@/features/deliveries/driver-registry";
import { verifyServerPermission } from "@/lib/auth/server-session";
import { isSupabaseConfigured, getServiceRoleKey } from "@/lib/config/env";
import { createServerSupabaseClient, createAdminSupabaseClient } from "@/lib/supabase/server";

async function getMutationSupabaseClient() {
  const serviceRoleKey = getServiceRoleKey();
  if (serviceRoleKey) {
    return createAdminSupabaseClient();
  }
  return await createServerSupabaseClient();
}

const moneySchema = z.number().finite().min(0);

type MutationSupabaseClient = Awaited<ReturnType<typeof getMutationSupabaseClient>>;

/** "First, Second" (the app's two-helper format) into separate names. */
function splitHelperNames(value: string | null | undefined): string[] {
  return (value ?? "")
    .split(/[,/&]/)
    .map((name) => name.trim())
    .filter(Boolean)
    .slice(0, 2);
}

/** Finds an active helper by name, or registers one. Returns null when the name is blank. */
async function findOrCreateHelperId(supabase: MutationSupabaseClient, name: string): Promise<string | null> {
  const fullName = name.trim();
  if (!fullName) return null;
  const { data: existing } = await supabase
    .from("employees")
    .select("id")
    .eq("assignment_type", "Helper")
    .ilike("full_name", fullName)
    .limit(1)
    .maybeSingle();
  if (existing) return existing.id as string;
  const { data: created } = await supabase
    .from("employees")
    .insert({
      employee_code: `HLP-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      full_name: fullName,
      assignment_type: "Helper",
      is_active: true,
    })
    .select("id")
    .maybeSingle();
  return (created?.id as string | undefined) ?? null;
}
const optionalMoneySchema = moneySchema.nullable();
const expenseStatusSchema = z.enum(["confirmed", "not_applicable", "unknown"]);

const createDeliverySchema = z.object({
  waybillNumber: z.string().trim().optional().default(""),
  deliveryDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Valid YYYY-MM-DD delivery date is required.")
    .optional()
    .default(() => new Date().toISOString().split("T")[0]),
  clientName: z.string().trim().optional().default(""),
  plateNumber: z.string().trim().min(1, "Truck plate number is required."),
  truckTemperature: z.string().trim().optional().default(""),
  origin: z.string().trim().optional().default("No record"),
  distanceKm: moneySchema.optional().default(0),
  fuelRate: moneySchema.optional().default(0),
  deliveryRate: z.number().finite().min(0, "Delivery revenue cannot be negative.").optional().default(0),
  // Part of deliveryRate (total revenue) that is additional charges.
  additionalCharges: z.number().finite().min(0, "Additional charges cannot be negative.").nullable().optional().default(null),
  idempotencyKey: z.string().uuid().optional().default(() => crypto.randomUUID()),
  dieselExpenses: optionalMoneySchema.optional().default(null),
  dieselExpensesStatus: expenseStatusSchema.optional().default("confirmed"),
  tollGateExpenses: optionalMoneySchema.optional().default(null),
  tollGateExpensesStatus: expenseStatusSchema.optional().default("confirmed"),
  tollGateBreakdown: z.string().trim().default(""),
  driverAllowance: optionalMoneySchema.optional().default(null),
  driverAllowanceStatus: expenseStatusSchema.optional().default("confirmed"),
  driverDailyRate: optionalMoneySchema.optional().default(null),
  driverDailyRateStatus: expenseStatusSchema.optional().default("confirmed"),
  driverName: z.string().trim().optional().default(""),
  recordingDelayed: z.boolean().default(false),
  helperAllowance: optionalMoneySchema.optional().default(null),
  helperAllowanceStatus: expenseStatusSchema.optional().default("confirmed"),
  helperDailyRate: optionalMoneySchema.optional().default(null),
  helperDailyRateStatus: expenseStatusSchema.optional().default("confirmed"),
  helperName: z.string().trim().optional().default(""),
  hasSecondHelper: z.boolean().default(false),
  helper2Allowance: optionalMoneySchema.optional().nullable().default(null),
  helper2AllowanceStatus: expenseStatusSchema.optional().default("not_applicable"),
  helper2DailyRate: optionalMoneySchema.optional().nullable().default(null),
  helper2DailyRateStatus: expenseStatusSchema.optional().default("not_applicable"),
  helper2Name: z.string().trim().optional().nullable().default(""),
  otherExpenses: optionalMoneySchema.optional().default(null),
  otherExpensesStatus: expenseStatusSchema.optional().default("confirmed"),
  dropoffs: z
    .array(
      z.object({
        storeName: z.string().trim().optional().default(""),
        destinationArea: z.string().trim().optional().default(""),
        dropoffCount: z.number().int().min(1).default(1).optional(),
        entryFee: optionalMoneySchema.optional().default(null),
        entryFeeStatus: expenseStatusSchema.optional().default("confirmed"),
        podSubmitted: z.boolean().default(false),
        supportingDocsComplete: z.boolean().default(false),
        documentRef: z.string().trim().default("Pending upload"),
      }),
    )
    .optional()
    .default([]),
  supportingDocuments: z
    .array(
      z.union([
        z.string().trim(),
        z.object({
          id: z.string().optional(),
          name: z.string().trim(),
          dropoffId: z.string().nullable().optional(),
          storeName: z.string().nullable().optional(),
          fileUrl: z.string().nullable().optional(),
          uploadedAt: z.string().optional(),
        }),
      ]),
    )
    .optional()
    .default([]),
  notes: z.string().trim().nullable().optional().default(null),
}).superRefine((data, context) => {
  if ((data.additionalCharges ?? 0) > (data.deliveryRate ?? 0)) {
    context.addIssue({ code: "custom", path: ["additionalCharges"], message: "Additional charges cannot exceed the delivery revenue." });
  }
  const pairs = [
    ["dieselExpenses", data.dieselExpenses, data.dieselExpensesStatus],
    ["tollGateExpenses", data.tollGateExpenses, data.tollGateExpensesStatus],
    ["driverAllowance", data.driverAllowance, data.driverAllowanceStatus],
    ["driverDailyRate", data.driverDailyRate, data.driverDailyRateStatus],
    ["helperAllowance", data.helperAllowance, data.helperAllowanceStatus],
    ["helperDailyRate", data.helperDailyRate, data.helperDailyRateStatus],
    ["otherExpenses", data.otherExpenses, data.otherExpensesStatus],
  ] as const;
  for (const [field, amount, status] of pairs) {
    if (status === "not_applicable" && amount != null) {
      context.addIssue({ code: "custom", path: [field], message: "Not applicable expenses must not contain an amount." });
    }
  }
  if (data.hasSecondHelper) {
    const helper2Pairs = [
      ["helper2Allowance", data.helper2Allowance, data.helper2AllowanceStatus],
      ["helper2DailyRate", data.helper2DailyRate, data.helper2DailyRateStatus],
    ] as const;
    for (const [field, amount, status] of helper2Pairs) {
      if (status === "not_applicable" && amount != null) {
        context.addIssue({ code: "custom", path: [field], message: "Not applicable expenses must not contain an amount." });
      }
    }
  }
  data.dropoffs.forEach((dropoff, index) => {
    const cleanStore =
      dropoff.storeName.trim().toLowerCase() === "pending store" ? "" : dropoff.storeName.trim();
    const cleanLocation =
      dropoff.destinationArea.trim().toLowerCase() === "pending destination"
        ? ""
        : dropoff.destinationArea.trim();
    if (!cleanStore && !cleanLocation) {
      context.addIssue({
        code: "custom",
        path: ["dropoffs", index, "storeName"],
        message: `Drop-off #${index + 1} must have at least a store name or a location.`,
      });
    }
    if (dropoff.entryFeeStatus === "not_applicable" && dropoff.entryFee != null) {
      context.addIssue({ code: "custom", path: ["dropoffs", index, "entryFee"], message: "Not applicable entry fees must not contain an amount." });
    }
  });
});

const finalizeFinancialsSchema = z.object({
  action: z.literal("finalize_financials"),
  deliveryId: z.string().trim().min(1),
  expectedVersion: z.number().int().positive(),
  idempotencyKey: z.string().trim().default(() => crypto.randomUUID()),
  fallbackRecord: z.record(z.string(), z.unknown()).optional(),
});

const correctFinancialsSchema = z.object({
  action: z.literal("correct_financials"),
  deliveryId: z.string().trim().min(1),
  expectedVersion: z.number().int().positive(),
  idempotencyKey: z.string().trim().default(() => crypto.randomUUID()),
  reason: z.string().trim().min(5),
  changes: z.record(z.string(), z.unknown()),
  fallbackRecord: z.record(z.string(), z.unknown()).optional(),
});

const deliveryMutationSchema = z.discriminatedUnion("action", [
  finalizeFinancialsSchema,
  correctFinancialsSchema,
]);

export async function GET(request: Request) {
  const auth = await verifyServerPermission("deliveries:view");
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, code: auth.code, message: auth.message },
      { status: auth.status },
    );
  }

  const requestUrl = new URL(request.url);
  const requestedId = requestUrl.searchParams.get("id")?.trim();
  if (requestedId) {
    if (!isSupabaseConfigured()) {
      const mockList = listSmallMockDeliveryRecords({
        page: 1,
        pageSize: 1000,
        sort: "delivery_date",
        direction: "desc",
      });
      const cleanReq = requestedId.replace(/^#/, "").toLowerCase();
      const found = mockList.items.find(
        (item) =>
          item.id.toLowerCase() === cleanReq ||
          item.waybillNumber.replace(/^#/, "").toLowerCase() === cleanReq,
      );
      return NextResponse.json({
        ok: true,
        source: "bundled-mock",
        items: found ? [found] : [],
        total: found ? 1 : 0,
      });
    }
    try {
      const item = await getDeliveryRecordById(requestedId);
      return NextResponse.json({
        ok: true,
        items: item ? [item] : [],
        total: item ? 1 : 0,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to load delivery record.";
      if (
        message.includes("schema cache") ||
        message.includes("does not exist") ||
        message.includes("relation") ||
        message.includes("delivery_ledger")
      ) {
        return NextResponse.json({ ok: true, items: [], total: 0 });
      }
      return NextResponse.json(
        { ok: false, code: "DELIVERY_QUERY_FAILED", message },
        { status: 500 },
      );
    }
  }

  const parsedQuery = parseDeliveryListQuery(requestUrl.searchParams);
  if (!parsedQuery.ok) {
    return NextResponse.json(
      { ok: false, code: "INVALID_QUERY", message: parsedQuery.message },
      { status: 400 },
    );
  }

  if (!isSupabaseConfigured()) {
    return NextResponse.json({
      ok: true,
      source: "bundled-mock",
      ...listSmallMockDeliveryRecords(parsedQuery.value),
    });
  }

  try {
    const result = await listDeliveryRecords(parsedQuery.value);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to load delivery records.";
    // If Supabase schema cache is missing delivery_ledger or unmigrated, gracefully fallback to bundled mock data
    if (
      message.includes("schema cache") ||
      message.includes("does not exist") ||
      message.includes("relation") ||
      message.includes("delivery_ledger")
    ) {
      console.warn("Supabase schema missing delivery_ledger; falling back to bundled mock data:", message);
      return NextResponse.json({
        ok: true,
        source: "bundled-mock",
        fallbackNotice: message,
        ...listSmallMockDeliveryRecords(parsedQuery.value),
      });
    }

    return NextResponse.json(
      {
        ok: false,
        code: "DELIVERY_QUERY_FAILED",
        message,
      },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const auth = await verifyServerPermission("deliveries:create");
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, code: auth.code, message: auth.message },
      { status: auth.status },
    );
  }

  const rawBody = await request.json().catch(() => null);
  const parsed = createDeliverySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid delivery record payload.",
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      { status: 400 },
    );
  }
  // "abc1234" and "ABC-1234" are the same plate as "ABC 1234".
  parsed.data.plateNumber = normalizePlateNumber(parsed.data.plateNumber);

  const effectiveWindowRole =
    auth.actor.isSuperadmin || auth.actor.roles.includes("admin")
      ? "admin"
      : auth.actor.role;
  const deliveryDatePolicy = validateDeliveryDateWindow(
    parsed.data.deliveryDate,
    undefined,
    effectiveWindowRole,
    { waybillNumber: parsed.data.waybillNumber },
  );
  if (!deliveryDatePolicy.ok) {
    return NextResponse.json(
      { ok: false, code: "DELIVERY_DATE_OUTSIDE_WINDOW", message: deliveryDatePolicy.message },
      { status: 400 },
    );
  }

  const normDriver = (parsed.data.driverName ?? "").trim().toLowerCase();
  const normHelper1 = (parsed.data.helperName ?? "").trim().toLowerCase();
  const normHelper2 =
    parsed.data.hasSecondHelper && parsed.data.helper2Name
      ? parsed.data.helper2Name.trim().toLowerCase()
      : "";
  if (normDriver && normHelper1 && normDriver === normHelper1) {
    return NextResponse.json(
      {
        ok: false,
        code: "DUPLICATE_CREW_ASSIGNMENT",
        message: "The same employee cannot be assigned as both Driver and Helper on the same trip.",
      },
      { status: 400 },
    );
  }
  if (normDriver && normHelper2 && normDriver === normHelper2) {
    return NextResponse.json(
      {
        ok: false,
        code: "DUPLICATE_CREW_ASSIGNMENT",
        message: "The same employee cannot be assigned as both Driver and Helper 2 on the same trip.",
      },
      { status: 400 },
    );
  }
  if (normHelper1 && normHelper2 && normHelper1 === normHelper2) {
    return NextResponse.json(
      {
        ok: false,
        code: "DUPLICATE_CREW_ASSIGNMENT",
        message: "Helper 1 and Helper 2 must be different employees.",
      },
      { status: 400 },
    );
  }

  let combinedHelperAllowance = parsed.data.helperAllowance;
  let combinedHelperAllowanceStatus = parsed.data.helperAllowanceStatus;
  let combinedHelperDailyRate = parsed.data.helperDailyRate;
  let combinedHelperDailyRateStatus = parsed.data.helperDailyRateStatus;

  if (parsed.data.hasSecondHelper) {
    if (parsed.data.helperAllowanceStatus === "unknown" || parsed.data.helper2AllowanceStatus === "unknown") {
      combinedHelperAllowance = null;
      combinedHelperAllowanceStatus = "unknown";
    } else if (parsed.data.helperAllowanceStatus === "confirmed" || parsed.data.helper2AllowanceStatus === "confirmed") {
      const h1 = parsed.data.helperAllowanceStatus === "confirmed" ? (parsed.data.helperAllowance ?? 0) : 0;
      const h2 = parsed.data.helper2AllowanceStatus === "confirmed" ? (parsed.data.helper2Allowance ?? 0) : 0;
      combinedHelperAllowance = h1 + h2;
      combinedHelperAllowanceStatus = "confirmed";
    } else {
      combinedHelperAllowance = null;
      combinedHelperAllowanceStatus = "not_applicable";
    }

    if (parsed.data.helperDailyRateStatus === "unknown" || parsed.data.helper2DailyRateStatus === "unknown") {
      combinedHelperDailyRate = null;
      combinedHelperDailyRateStatus = "unknown";
    } else if (parsed.data.helperDailyRateStatus === "confirmed" || parsed.data.helper2DailyRateStatus === "confirmed") {
      const r1 = parsed.data.helperDailyRateStatus === "confirmed" ? (parsed.data.helperDailyRate ?? 0) : 0;
      const r2 = parsed.data.helper2DailyRateStatus === "confirmed" ? (parsed.data.helper2DailyRate ?? 0) : 0;
      combinedHelperDailyRate = r1 + r2;
      combinedHelperDailyRateStatus = "confirmed";
    } else {
      combinedHelperDailyRate = null;
      combinedHelperDailyRateStatus = "not_applicable";
    }
  }

  const helperNames = [parsed.data.helperName, parsed.data.helper2Name]
    .filter((n): n is string => Boolean(n && n.trim()))
    .join(", ") || null;

  const runMockCreateDelivery = () => {
    const rawPlate = parsed.data.plateNumber.trim().toUpperCase();
    const rawPlateClean = rawPlate.replace(/\s+/g, "");
    let truck =
      getFleetTrucks().find(
        (item) =>
          item.plateNumber.toUpperCase() === rawPlate ||
          item.plateNumber.replace(/\s+/g, "").toUpperCase() === rawPlateClean,
      ) ??
      SMALL_MOCK_DATABASE.trucks.find(
        (item) =>
          item.plateNumber.toUpperCase() === rawPlate ||
          item.plateNumber.replace(/\s+/g, "").toUpperCase() === rawPlateClean,
      );

    if (!truck) {
      // A truck registered from this delivery must have a valid plate.
      if (!isValidPlateNumber(rawPlate)) {
        return NextResponse.json({ ok: false, code: "INVALID_PLATE_NUMBER", message: PLATE_NUMBER_FORMAT_MESSAGE }, { status: 400 });
      }
      const registered = registerFleetTruck({
        id: `truck-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        plateNumber: normalizePlateNumber(rawPlate),
        truckType: "6-Wheeler",
        ownershipType: "Owned",
        rateBasis: "Redeemed Rate",
        provider: null,
        contactPerson: null,
      });
      if (registered.ok) {
        truck = registered.truck;
      }
    }

    if (!truck) {
      return NextResponse.json(
        { ok: false, code: "INVALID_TRUCK", message: "Select an available Fleet truck." },
        { status: 400 },
      );
    }

    const isSubconTruck =
      truck.ownershipType === "Subcontracted" ||
      rawPlate.startsWith("SUB-") ||
      rawPlate.includes("SUBCON");

    let effectiveWaybill = parsed.data.waybillNumber.trim();
    if (!effectiveWaybill) {
      if (isSubconTruck) {
        effectiveWaybill = `WB-SUBCON-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      } else {
        return NextResponse.json(
          { ok: false, code: "WAYBILL_REQUIRED", message: "Waybill number is required for owned trucks." },
          { status: 400 },
        );
      }
    }

    const rawClientName = parsed.data.clientName.trim();
    const client = rawClientName
      ? (getMockClients().find((item) => item.name.toLowerCase() === rawClientName.toLowerCase()) ?? registerMockClient(rawClientName))
      : { id: "pending-client", name: "Pending Client" };

    if (
      SMALL_MOCK_DATABASE.deliveries.some((item) => item.record.waybillNumber === effectiveWaybill) ||
      dynamicMockDeliveries.some((item) => item.record.waybillNumber === effectiveWaybill)
    ) {
      return NextResponse.json(
        { ok: false, code: "DUPLICATE_WAYBILL", message: `Waybill ${effectiveWaybill} already exists.` },
        { status: 409 },
      );
    }

    const crewValidation = validateDeliveryCrewAssignment({
      driverName: parsed.data.driverName,
      helperName: parsed.data.helperName,
      helper2Name: parsed.data.helper2Name,
      hasSecondHelper: parsed.data.hasSecondHelper,
    });
    if (!crewValidation.ok) {
      return NextResponse.json(
        { ok: false, code: crewValidation.code, message: crewValidation.message },
        { status: 400 },
      );
    }

    if (parsed.data.driverName.trim()) {
      const driverEligibility = isCrewMemberEligibleForNewDelivery(parsed.data.driverName);
      if (!driverEligibility.ok) {
        return NextResponse.json({ ok: false, code: "CREW_INACTIVE", message: driverEligibility.message }, { status: 400 });
      }
    }

    if (parsed.data.helperName.trim()) {
      const helper1Eligibility = isCrewMemberEligibleForNewDelivery(parsed.data.helperName);
      if (!helper1Eligibility.ok) {
        return NextResponse.json({ ok: false, code: "CREW_INACTIVE", message: helper1Eligibility.message }, { status: 400 });
      }
    }

    if (parsed.data.hasSecondHelper && parsed.data.helper2Name && parsed.data.helper2Name.trim()) {
      const helper2Eligibility = isCrewMemberEligibleForNewDelivery(parsed.data.helper2Name);
      if (!helper2Eligibility.ok) {
        return NextResponse.json({ ok: false, code: "CREW_INACTIVE", message: helper2Eligibility.message }, { status: 400 });
      }
    }

    const dropoffsList = parsed.data.dropoffs ?? [];
    const calculatedEntryFees = dropoffsList.reduce((sum, d) => sum + (d.entryFee ?? 0), 0);
    const hasUnknownEntry = dropoffsList.some((d) => d.entryFeeStatus === "unknown");
    const calculatedEntryFeesStatus: ExpenseResolutionStatus = hasUnknownEntry ? "unknown" : "confirmed";

    const record = buildDeliveryTripRecord({
      id: parsed.data.idempotencyKey,
      waybillNumber: effectiveWaybill,
      deliveryDate: parsed.data.deliveryDate,
      recordingDelayed: parsed.data.recordingDelayed || deliveryDatePolicy.isLate,
      clientName: client.name,
      plateNumber: truck.plateNumber,
      truckType: truck.truckType,
      truckTemperature: (parsed.data.truckTemperature || "Ambient") as TruckTemperature,
      truckOwnership: truck.ownershipType,
      rateBasis: truck.rateBasis,
      origin: parsed.data.origin || "No record",
      distanceKm: parsed.data.distanceKm ?? 0,
      fuelRate: parsed.data.fuelRate ?? 0,
      deliveryRate: parsed.data.deliveryRate ?? 0,
      expenses: {
        dieselExpenses: parsed.data.dieselExpenses,
        tollGateExpenses: parsed.data.tollGateExpenses,
        tollGateBreakdown: parsed.data.tollGateBreakdown,
        entryFees: calculatedEntryFees,
        driverAllowance: parsed.data.driverAllowance,
        driverDailyRate: parsed.data.driverDailyRate,
        helperAllowance: combinedHelperAllowance,
        helperDailyRate: combinedHelperDailyRate,
        otherExpenses: parsed.data.otherExpenses,
      },
      expenseStates: {
        dieselExpenses: parsed.data.dieselExpensesStatus,
        tollGateExpenses: parsed.data.tollGateExpensesStatus,
        entryFees: calculatedEntryFeesStatus,
        driverAllowance: parsed.data.driverAllowanceStatus,
        driverDailyRate: parsed.data.driverDailyRateStatus,
        helperAllowance: combinedHelperAllowanceStatus,
        helperDailyRate: combinedHelperDailyRateStatus,
        otherExpenses: parsed.data.otherExpensesStatus,
      },
      dropoffs: dropoffsList.map((dropoff, index) => ({
        ...dropoff,
        id: `${parsed.data.idempotencyKey}-stop-${index + 1}`,
        sequence: index + 1,
      })),
      supportingDocuments: parsed.data.supportingDocuments,
      notes: parsed.data.notes?.trim() || null,
    });
    record.additionalCharges = parsed.data.additionalCharges ?? 0;
    recordAuditEntry({ actorId: auth.actor.id, actorEmail: auth.actor.email, action: "delivery.created", entityType: "delivery", entityId: record.id, summary: `Recorded delivery ${record.waybillNumber}.`, changes: { clientName: record.clientName, plateNumber: record.plateNumber, deliveryRate: record.deliveryRate } });
    if (parsed.data.driverName.trim()) {
      registerFleetDriver({ fullName: parsed.data.driverName.trim(), assignmentType: "Driver" });
    }
    if (parsed.data.helperName.trim()) {
      registerFleetDriver({ fullName: parsed.data.helperName.trim(), assignmentType: "Helper" });
    }
    if (parsed.data.helper2Name && parsed.data.helper2Name.trim()) {
      registerFleetDriver({ fullName: parsed.data.helper2Name.trim(), assignmentType: "Helper" });
    }
    dynamicMockDeliveries.push({
      record,
      clientId: client.id,
      truckId: truck.id,
      driverId: "",
      helperId: "",
      driverName: parsed.data.driverName || null,
      helperName: helperNames,
      scenario: "User-recorded delivery.",
    });
    savePersistedMockDeliveries();
    return NextResponse.json({
      ok: true,
      source: "browser-local",
      deliveryId: record.id,
      previewRecord: {
        ...record,
        clientId: client.id,
        truckId: truck.id,
        deliveryStatus: "Completed",
        driverName: parsed.data.driverName || null,
        helperName: helperNames,
      },
      recordedBy: { id: auth.actor.id, email: auth.actor.email, role: auth.actor.role },
    }, { status: 201 });
  }

  if (!isSupabaseConfigured()) {
    return runMockCreateDelivery();
  }

  const supabase = await getMutationSupabaseClient();
  const rawClientName = parsed.data.clientName.trim();

  // Ensure new client exists in public.clients if client name is provided
  let clientId: string | null = null;
  if (rawClientName) {
    const { data: existingClient, error: clientLookupError } = await supabase
      .from("clients")
      .select("id")
      .ilike("name", rawClientName)
      .eq("is_active", true)
      .maybeSingle();

    if (
      clientLookupError &&
      (clientLookupError.message.includes("schema cache") ||
        clientLookupError.message.includes("does not exist") ||
        clientLookupError.message.includes("relation") ||
        clientLookupError.message.includes("clients"))
    ) {
      return runMockCreateDelivery();
    }

    if (existingClient) {
      clientId = existingClient.id;
    } else {
      const clientCode =
        rawClientName
          .split(/\s+/)
          .map((w) => w[0])
          .join("")
          .replace(/[^A-Za-z0-9]/g, "")
          .toUpperCase()
          .slice(0, 6) || "CLI";

      const { data: insertedClient, error: clientInsertError } = await supabase.from("clients").insert({
        name: rawClientName,
        client_code: clientCode,
        code: clientCode,
        is_active: true,
      }).select("id").maybeSingle();

      if (clientInsertError && clientInsertError.code !== "23505") {
        if (
          clientInsertError.message.includes("schema cache") ||
          clientInsertError.message.includes("does not exist") ||
          clientInsertError.message.includes("relation")
        ) {
          return runMockCreateDelivery();
        }
        return NextResponse.json(
          { ok: false, code: "CLIENT_CREATE_FAILED", message: clientInsertError.message },
          { status: 400 },
        );
      }
      clientId = insertedClient?.id ?? null;
    }
  }

  // Ensure truck exists in public.trucks so RPC does not throw INVALID_TRUCK
  const rawPlate = parsed.data.plateNumber.trim().toUpperCase();
  const { data: existingTruck } = await supabase
    .from("trucks")
    .select("id, ownership_type")
    .ilike("plate_number", rawPlate)
    .eq("is_active", true)
    .maybeSingle();

  const isSubconTruck =
    existingTruck?.ownership_type === "Subcontracted" ||
    rawPlate.startsWith("SUB-") ||
    rawPlate.includes("SUBCON");

  let effectiveWaybill = parsed.data.waybillNumber.trim();
  if (!effectiveWaybill) {
    if (isSubconTruck) {
      effectiveWaybill = `WB-SUBCON-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    } else {
      return NextResponse.json(
        { ok: false, code: "WAYBILL_REQUIRED", message: "Waybill number is required for owned trucks." },
        { status: 400 },
      );
    }
  }

  if (!existingTruck) {
    // A truck registered from this delivery must have a valid plate.
    if (!isValidPlateNumber(rawPlate)) {
      return NextResponse.json({ ok: false, code: "INVALID_PLATE_NUMBER", message: PLATE_NUMBER_FORMAT_MESSAGE }, { status: 400 });
    }
    const { error: truckInsertError } = await supabase.from("trucks").insert({
      plate_number: normalizePlateNumber(rawPlate),
      truck_type: "6-Wheeler",
      ownership_type: isSubconTruck ? "Subcontracted" : "Owned",
      rate_basis: isSubconTruck ? "Trucker Rate" : "Redeemed Rate",
      is_active: true,
    });
    if (truckInsertError && truckInsertError.code !== "23505") {
      if (
        truckInsertError.message.includes("schema cache") ||
        truckInsertError.message.includes("does not exist") ||
        truckInsertError.message.includes("relation")
      ) {
        return runMockCreateDelivery();
      }
      return NextResponse.json(
        { ok: false, code: "TRUCK_CREATE_FAILED", message: truckInsertError.message },
        { status: 400 },
      );
    }
  }

  const normalizedDriverName = parsed.data.driverName.trim();
  let driverId: string | null = null;
  if (normalizedDriverName) {
    const { data: existingDriver, error: driverLookupError } = await supabase
      .from("employees")
      .select("id")
      .ilike("full_name", normalizedDriverName)
      .eq("assignment_type", "Driver")
      .eq("is_active", true)
      .maybeSingle();
    if (driverLookupError) {
      if (
        driverLookupError.message.includes("schema cache") ||
        driverLookupError.message.includes("does not exist") ||
        driverLookupError.message.includes("relation")
      ) {
        return runMockCreateDelivery();
      }
      return NextResponse.json(
        { ok: false, code: "DRIVER_LOOKUP_FAILED", message: driverLookupError.message },
        { status: 400 },
      );
    }
    driverId = existingDriver?.id ?? null;
    if (!driverId) {
      const { data: createdDriver, error: driverInsertError } = await supabase
        .from("employees")
        .insert({
          employee_code: `DRV-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
          full_name: normalizedDriverName,
          assignment_type: "Driver",
          is_active: true,
        })
        .select("id")
        .single();
      if (driverInsertError?.code === "23505") {
        const { data: concurrentDriver, error: concurrentLookupError } = await supabase
          .from("employees")
          .select("id")
          .ilike("full_name", normalizedDriverName)
          .eq("assignment_type", "Driver")
          .eq("is_active", true)
          .single();
        if (concurrentLookupError || !concurrentDriver) {
          return NextResponse.json(
            { ok: false, code: "DRIVER_LOOKUP_FAILED", message: concurrentLookupError?.message ?? "Unable to reuse driver." },
            { status: 400 },
          );
        }
        driverId = concurrentDriver.id;
      } else if (driverInsertError || !createdDriver) {
        if (
          driverInsertError?.message.includes("schema cache") ||
          driverInsertError?.message.includes("does not exist") ||
          driverInsertError?.message.includes("relation")
        ) {
          return runMockCreateDelivery();
        }
        return NextResponse.json(
          { ok: false, code: "DRIVER_CREATE_FAILED", message: driverInsertError?.message ?? "Unable to save driver." },
          { status: 400 },
        );
      } else {
        driverId = createdDriver.id;
      }
    }
  }

  const normalizedHelperName = parsed.data.helperName?.trim();
  let helperId: string | null = null;
  if (normalizedHelperName) {
    const { data: existingHelper } = await supabase
      .from("employees")
      .select("id")
      .ilike("full_name", normalizedHelperName)
      .eq("assignment_type", "Helper")
      .eq("is_active", true)
      .maybeSingle();

    if (existingHelper) {
      helperId = existingHelper.id;
    } else {
      const { data: createdHelper } = await supabase
        .from("employees")
        .insert({
          employee_code: `HLP-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
          full_name: normalizedHelperName,
          assignment_type: "Helper",
          is_active: true,
        })
        .select("id")
        .maybeSingle();
      helperId = createdHelper?.id ?? null;
    }
  }

  const dropoffsList = parsed.data.dropoffs ?? [];
  const calculatedEntryFees = dropoffsList.reduce((sum, d) => sum + (d.entryFee ?? 0), 0);
  const hasUnknownEntry = dropoffsList.some((d) => d.entryFeeStatus === "unknown");
  const calculatedEntryFeesStatus: ExpenseResolutionStatus = hasUnknownEntry ? "unknown" : "confirmed";

  const { data: deliveryId, error } = await supabase.rpc("create_delivery_record", {
    p_record: {
      ...parsed.data,
      waybillNumber: effectiveWaybill,
      entryFees: calculatedEntryFees,
      entryFeesStatus: calculatedEntryFeesStatus,
      helperAllowance: combinedHelperAllowance,
      helperAllowanceStatus: combinedHelperAllowanceStatus,
      helperDailyRate: combinedHelperDailyRate,
      helperDailyRateStatus: combinedHelperDailyRateStatus,
      driverId,
      helperId,
    },
    p_dropoffs: parsed.data.dropoffs,
  });

  if (error) {
    if (
      error.message.includes("schema cache") ||
      error.message.includes("does not exist") ||
      error.message.includes("create_delivery_record")
    ) {
      return runMockCreateDelivery();
    }
    const duplicate = error.code === "23505" || error.message.includes("waybill_number");
    const invalidClient = error.message.includes("INVALID_CLIENT");
    const invalidTruck = error.message.includes("INVALID_TRUCK");
    const code = duplicate
      ? "DUPLICATE_WAYBILL"
      : invalidClient
        ? "INVALID_CLIENT"
        : invalidTruck
          ? "INVALID_TRUCK"
          : "DELIVERY_CREATE_FAILED";
    const message = duplicate
      ? `Waybill ${effectiveWaybill} already exists.`
      : invalidClient
        ? "Select an active client record."
        : invalidTruck
          ? "Select an active truck from Fleet."
          : error.message;

    return NextResponse.json(
      { ok: false, code, message },
      { status: duplicate ? 409 : 400 },
    );
  }

  // The create RPC predates these columns, so they are written right after it.
  const helper2Id =
    parsed.data.hasSecondHelper && parsed.data.helper2Name?.trim()
      ? await findOrCreateHelperId(supabase, parsed.data.helper2Name)
      : null;
  const extraColumns: Record<string, unknown> = {};
  if ((parsed.data.additionalCharges ?? 0) > 0) extraColumns.additional_charges = parsed.data.additionalCharges;
  if (helper2Id && helper2Id !== helperId) extraColumns.helper2_id = helper2Id;
  let saveWarning: string | null = null;
  if (Object.keys(extraColumns).length > 0) {
    const { error: extraError } = await supabase.from("deliveries").update(extraColumns).eq("id", deliveryId);
    if (extraError) {
      saveWarning = "The delivery was saved, but its additional charges or second helper could not be stored. Edit the delivery to add them again.";
    }
  }

  recordAuditEntry({ actorId: auth.actor.id, actorEmail: auth.actor.email, action: "delivery.created", entityType: "delivery", entityId: String(deliveryId), summary: `Recorded delivery ${effectiveWaybill}.`, changes: { clientName: parsed.data.clientName, plateNumber: parsed.data.plateNumber, deliveryRate: parsed.data.deliveryRate } });

  return NextResponse.json(
    {
      ok: true,
      deliveryId,
      ...(saveWarning ? { warning: saveWarning } : {}),
      recordedBy: { id: auth.actor.id, email: auth.actor.email, role: auth.actor.role },
    },
    { status: 201 },
  );
}

export async function PATCH(request: Request) {
  const rawBody = await request.json().catch(() => null);
  const parsed = deliveryMutationSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid delivery update payload.",
      },
      { status: 400 },
    );
  }

  const mutation = parsed.data;

  const requiredPermission =
    mutation.action === "finalize_financials" ? "deliveries:complete" : "deliveries:edit";
  let auth = await verifyServerPermission(requiredPermission);
  if (!auth.ok && mutation.action === "correct_financials") {
    auth = await verifyServerPermission("deliveries:complete");
  }
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, code: auth.code, message: auth.message },
      { status: auth.status },
    );
  }

  const actor = auth.actor;

  if (mutation.action === "correct_financials") {
    const effectiveWindowRole =
      actor.isSuperadmin || actor.roles.includes("admin") ? "admin" : actor.role;
    const originalDate =
      typeof mutation.fallbackRecord?.deliveryDate === "string"
        ? mutation.fallbackRecord.deliveryDate.slice(0, 10)
        : "";
    const nextDate =
      typeof mutation.changes.deliveryDate === "string"
        ? mutation.changes.deliveryDate.slice(0, 10)
        : originalDate;
    const waybillRef =
      (typeof mutation.changes.waybillNumber === "string" && mutation.changes.waybillNumber.trim()) ||
      (typeof mutation.fallbackRecord?.waybillNumber === "string"
        ? mutation.fallbackRecord.waybillNumber.trim()
        : "");
    const dateToValidate = originalDate && nextDate && originalDate < nextDate ? originalDate : nextDate || originalDate;
    if (dateToValidate) {
      const editWindowPolicy = validateDeliveryDateWindow(
        dateToValidate,
        undefined,
        effectiveWindowRole,
        { waybillNumber: waybillRef || undefined },
      );
      if (!editWindowPolicy.ok) {
        return NextResponse.json(
          {
            ok: false,
            code: "DELIVERY_DATE_OUTSIDE_WINDOW",
            requiresApprovalTicket: editWindowPolicy.requiresApprovalTicket,
            message: editWindowPolicy.message,
          },
          { status: 400 },
        );
      }
    }
  }

  const runMockDeliveryMutation = () => {
    const mockResult = mutation.action === "finalize_financials"
      ? finalizeSmallMockDelivery({
          deliveryId: mutation.deliveryId,
          expectedVersion: mutation.expectedVersion,
          fallbackRecord: mutation.fallbackRecord as any,
        })
      : correctSmallMockDelivery({
          deliveryId: mutation.deliveryId,
          expectedVersion: mutation.expectedVersion,
          changes: mutation.changes,
          reason: mutation.reason,
          fallbackRecord: mutation.fallbackRecord as any,
        });

    if (!mockResult.ok) {
      const isNotFound = mockResult.error.includes("NOT_FOUND");
      const isConflict = mockResult.error.includes("VERSION_CONFLICT");
      const isIncomplete = mockResult.error.includes("FINANCIALS_INCOMPLETE");
      return NextResponse.json(
        {
          ok: false,
          code: isNotFound
            ? "NOT_FOUND"
            : isConflict
              ? "VERSION_CONFLICT"
              : isIncomplete
                ? "FINANCIALS_INCOMPLETE"
                : "DELIVERY_UPDATE_FAILED",
          message: mockResult.error,
          preserveInput: true,
        },
        { status: isNotFound ? 404 : isConflict ? 409 : 400 },
      );
    }

    if (mutation.action === "finalize_financials") {
      recordAuditEntry({
        actorId: actor.id,
        actorEmail: actor.email,
        action: "delivery.financials_finalized",
        entityType: "delivery",
        entityId: mutation.deliveryId,
        summary: `Finalized trip financials for delivery ${mutation.deliveryId}.`,
        changes: { version: mutation.expectedVersion + 1 },
      });
    } else {
      recordAuditEntry({
        actorId: actor.id,
        actorEmail: actor.email,
        action: "delivery.financials_corrected",
        entityType: "delivery",
        entityId: mutation.deliveryId,
        summary: `Audited financial correction: ${mutation.reason}`,
        changes: mutation.changes,
      });
    }

    return NextResponse.json({
      ok: true,
      deliveryId: mutation.deliveryId,
      result: mockResult,
      changedBy: { id: actor.id, email: actor.email, role: actor.role },
    });
  };

  if (!isSupabaseConfigured()) {
    return runMockDeliveryMutation();
  }

  const supabase = await getMutationSupabaseClient();
  const correctionChanges = mutation.action === "correct_financials"
    ? {
        deliveryRate: mutation.changes.deliveryRate,
        ...((mutation.changes.expenses && typeof mutation.changes.expenses === "object")
          ? mutation.changes.expenses
          : {}),
        ...Object.fromEntries(
          Object.entries(
            mutation.changes.expenseStates && typeof mutation.changes.expenseStates === "object"
              ? mutation.changes.expenseStates
              : {},
          ).map(([key, value]) => [`${key}Status`, value]),
        ),
      }
    : null;
  const response = mutation.action === "finalize_financials"
    ? await supabase.rpc("finalize_delivery_financials", {
        p_delivery_id: mutation.deliveryId,
        p_expected_version: mutation.expectedVersion,
        p_idempotency_key: mutation.idempotencyKey,
      })
    : await supabase.rpc("correct_delivery_financials", {
        p_delivery_id: mutation.deliveryId,
        p_expected_version: mutation.expectedVersion,
        p_changes: correctionChanges,
        p_reason: mutation.reason,
        p_idempotency_key: mutation.idempotencyKey,
      });
  let { data, error } = response;

  if (
    error &&
    (error.message.includes("schema cache") ||
      error.message.includes("does not exist") ||
      error.message.includes("correct_delivery_financials") ||
      error.message.includes("finalize_delivery_financials"))
  ) {
    // Perform direct Supabase update when RPCs are not installed in the schema
    const { data: currentRow, error: fetchErr } = await supabase
      .from("deliveries")
      .select("id, version")
      .eq("id", mutation.deliveryId)
      .maybeSingle();

    if (fetchErr && (fetchErr.message.includes("schema cache") || fetchErr.message.includes("does not exist"))) {
      return runMockDeliveryMutation();
    }

    if (!currentRow) {
      return runMockDeliveryMutation();
    }

    const rawVersion = currentRow.version;
    const currentVersion = typeof rawVersion === "number" && rawVersion > 0 ? rawVersion : 1;
    if (currentVersion !== mutation.expectedVersion) {
      return NextResponse.json(
        {
          ok: false,
          code: "VERSION_CONFLICT",
          message: `VERSION_CONFLICT: Expected version ${mutation.expectedVersion}, but current version is ${currentVersion}.`,
          preserveInput: true,
        },
        { status: 409 },
      );
    }

    const nextVersion = currentVersion + 1;
    const directUpdates: Record<string, unknown> = {
      version: nextVersion,
      updated_at: new Date().toISOString(),
    };

    if (mutation.action === "finalize_financials") {
      directUpdates.financial_state = "finalized";
      directUpdates.financial_finalized_at = new Date().toISOString();
      directUpdates.financial_finalized_by = actor.id;
    } else {
      const chg = mutation.changes;
      if (typeof chg.waybillNumber === "string" && chg.waybillNumber.trim()) {
        directUpdates.waybill_number = chg.waybillNumber.trim();
      }
      if (typeof chg.deliveryDate === "string" && chg.deliveryDate.trim()) {
        directUpdates.delivery_date = chg.deliveryDate.trim().slice(0, 10);
      }
      if (typeof chg.origin === "string") directUpdates.origin = chg.origin.trim();
      if (typeof chg.distanceKm === "number") directUpdates.distance_km = chg.distanceKm;
      if (typeof chg.fuelRate === "number") directUpdates.fuel_rate = chg.fuelRate;
      if (typeof chg.deliveryRate === "number") directUpdates.delivery_rate = chg.deliveryRate;
      if (typeof chg.additionalCharges === "number" || chg.additionalCharges === null) {
        directUpdates.additional_charges = Math.max(0, Number(chg.additionalCharges ?? 0));
      }
      if (typeof chg.financialState === "string") directUpdates.financial_state = chg.financialState;

      if (typeof chg.clientName === "string" && chg.clientName.trim()) {
        const cName = chg.clientName.trim();
        let { data: clientRow } = await supabase
          .from("clients")
          .select("id")
          .ilike("name", cName)
          .maybeSingle();
        if (!clientRow) {
          const { data: createdClient } = await supabase
            .from("clients")
            .insert({ name: cName, is_active: true })
            .select("id")
            .single();
          clientRow = createdClient;
        }
        if (clientRow?.id) directUpdates.client_id = clientRow.id;
      }

      if (typeof chg.plateNumber === "string" && chg.plateNumber.trim()) {
        const plate = chg.plateNumber.trim().toUpperCase();
        const { data: truckRow } = await supabase
          .from("trucks")
          .select("id")
          .ilike("plate_number", plate)
          .maybeSingle();
        if (truckRow?.id) directUpdates.truck_id = truckRow.id;
      }

      const exp = (chg.expenses && typeof chg.expenses === "object" ? chg.expenses : {}) as Record<string, unknown>;
      const expStates = (chg.expenseStates && typeof chg.expenseStates === "object" ? chg.expenseStates : {}) as Record<string, unknown>;
      if (exp.dieselExpenses !== undefined) directUpdates.diesel_expenses = Number(exp.dieselExpenses ?? 0);
      if (typeof expStates.dieselExpenses === "string") directUpdates.diesel_expenses_status = expStates.dieselExpenses;
      if (exp.tollGateExpenses !== undefined) directUpdates.toll_gate_expenses = Number(exp.tollGateExpenses ?? 0);
      if (typeof expStates.tollGateExpenses === "string") directUpdates.toll_gate_expenses_status = expStates.tollGateExpenses;
      if (typeof exp.tollGateBreakdown === "string") directUpdates.toll_gate_breakdown = exp.tollGateBreakdown;
      if (exp.entryFees !== undefined) directUpdates.entry_fees = Number(exp.entryFees ?? 0);
      if (typeof expStates.entryFees === "string") directUpdates.entry_fees_status = expStates.entryFees;
      if (exp.driverAllowance !== undefined) directUpdates.driver_allowance = Number(exp.driverAllowance ?? 0);
      if (typeof expStates.driverAllowance === "string") directUpdates.driver_allowance_status = expStates.driverAllowance;
      if (exp.driverDailyRate !== undefined) directUpdates.driver_daily_rate = Number(exp.driverDailyRate ?? 0);
      if (typeof expStates.driverDailyRate === "string") directUpdates.driver_daily_rate_status = expStates.driverDailyRate;
      if (exp.helperAllowance !== undefined) directUpdates.helper_allowance = Number(exp.helperAllowance ?? 0);
      if (typeof expStates.helperAllowance === "string") directUpdates.helper_allowance_status = expStates.helperAllowance;
      if (exp.helperDailyRate !== undefined) directUpdates.helper_daily_rate = Number(exp.helperDailyRate ?? 0);
      if (typeof expStates.helperDailyRate === "string") directUpdates.helper_daily_rate_status = expStates.helperDailyRate;
      if (exp.otherExpenses !== undefined) directUpdates.other_expenses = Number(exp.otherExpenses ?? 0);
      if (typeof expStates.otherExpenses === "string") directUpdates.other_expenses_status = expStates.otherExpenses;
    }

    let updateQuery = supabase
      .from("deliveries")
      .update(directUpdates)
      .eq("id", mutation.deliveryId);
    updateQuery =
      rawVersion === null || rawVersion === undefined
        ? updateQuery.is("version", null)
        : updateQuery.eq("version", rawVersion);
    const { data: updatedRow, error: updateErr } = await updateQuery
      .select("id, version")
      .maybeSingle();

    if (updateErr) {
      return NextResponse.json(
        { ok: false, code: "DELIVERY_UPDATE_FAILED", message: updateErr.message, preserveInput: true },
        { status: 400 },
      );
    }
    if (!updatedRow) {
      return NextResponse.json(
        {
          ok: false,
          code: "VERSION_CONFLICT",
          message: "VERSION_CONFLICT: Delivery was modified concurrently by another user.",
          preserveInput: true,
        },
        { status: 409 },
      );
    }

    data = { version: nextVersion };
    error = null;
  }

  if (error) {
    const notFound = error.message.includes("NOT_FOUND");
    const conflict = error.message.includes("VERSION_CONFLICT");
    const incomplete = error.message.includes("FINANCIALS_INCOMPLETE");
    return NextResponse.json(
      {
        ok: false,
        code: notFound
          ? "NOT_FOUND"
          : conflict
            ? "VERSION_CONFLICT"
            : incomplete
              ? "FINANCIALS_INCOMPLETE"
              : "DELIVERY_UPDATE_FAILED",
        message: error.message,
        preserveInput: true,
      },
      { status: notFound ? 404 : conflict ? 409 : 400 },
    );
  }

  if (mutation.action === "correct_financials" && typeof mutation.changes.driverName === "string") {
    const driverName = mutation.changes.driverName.trim();
    if (driverName) {
      let { data: emp } = await supabase
        .from("employees")
        .select("id")
        .eq("assignment_type", "Driver")
        .ilike("full_name", driverName)
        .maybeSingle();
      if (!emp) {
        const { data: newEmp } = await supabase
          .from("employees")
          .insert({
            employee_code: `DRV-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
            full_name: driverName,
            assignment_type: "Driver",
            is_active: true,
          })
          .select("id")
          .single();
        emp = newEmp;
      }
      if (emp) {
        await supabase.from("deliveries").update({ driver_id: emp.id }).eq("id", mutation.deliveryId);
      }
    }
  }

  if (mutation.action === "correct_financials" && typeof mutation.changes.helperName === "string") {
    // "First, Second" names two helpers; each is its own employee record.
    const [firstHelper, secondHelper] = splitHelperNames(mutation.changes.helperName);
    if (firstHelper) {
      const helperId = await findOrCreateHelperId(supabase, firstHelper);
      const helper2Id = secondHelper ? await findOrCreateHelperId(supabase, secondHelper) : null;
      if (helperId) {
        await supabase
          .from("deliveries")
          .update({ helper_id: helperId, helper2_id: helper2Id && helper2Id !== helperId ? helper2Id : null })
          .eq("id", mutation.deliveryId);
      }
    }
  }

  if (mutation.action === "correct_financials" && (typeof mutation.changes.notes === "string" || mutation.changes.notes === null)) {
    try {
      await supabase.from("deliveries").update({ notes: mutation.changes.notes }).eq("id", mutation.deliveryId);
    } catch {
      // ignore
    }
  }

  if (mutation.action === "correct_financials" && typeof mutation.changes.deliveryStatus === "string" && mutation.changes.deliveryStatus.trim()) {
    // FR-019: a delivery is either Completed or Cancelled; cancelling is a status change, never a deletion.
    const nextStatus = mutation.changes.deliveryStatus.trim();
    if (nextStatus !== "Completed" && nextStatus !== "Cancelled") {
      return NextResponse.json(
        { ok: false, code: "INVALID_DELIVERY_STATUS", message: "Delivery status must be Completed or Cancelled." },
        { status: 400 },
      );
    }
    const { error: statusError } = await supabase
      .from("deliveries")
      .update({ delivery_status: nextStatus })
      .eq("id", mutation.deliveryId);
    if (statusError) {
      return NextResponse.json(
        { ok: false, code: "DELIVERY_STATUS_UPDATE_FAILED", message: `Could not change the delivery status: ${statusError.message}` },
        { status: 500 },
      );
    }
  }

  if (mutation.action === "correct_financials" && Array.isArray(mutation.changes.supportingDocuments)) {
    const { error: docsError } = await supabase
      .from("deliveries")
      .update({
        // Keep only the known fields of each entry.
        supporting_documents: (mutation.changes.supportingDocuments as unknown[]).flatMap((doc): SupportingDocumentItem[] => {
          if (typeof doc === "string") return doc.trim() ? [doc.trim()] : [];
          if (!doc || typeof doc !== "object") return [];
          const item = doc as Record<string, unknown>;
          const str = (value: unknown) => (typeof value === "string" ? value : null);
          const name = str(item.name)?.trim();
          if (!name) return [];
          return [{
            id: str(item.id) ?? undefined,
            name,
            dropoffId: str(item.dropoffId),
            storeName: str(item.storeName),
            fileUrl: str(item.fileUrl),
            uploadedAt: str(item.uploadedAt) ?? undefined,
          }];
        }),
      })
      .eq("id", mutation.deliveryId);
    if (docsError) {
      return NextResponse.json(
        {
          ok: false,
          code: "SUPPORTING_DOCUMENTS_SAVE_FAILED",
          message: `Supporting documents could not be saved: ${docsError.message}`,
        },
        { status: 500 },
      );
    }
  }

  if (mutation.action === "correct_financials" && Array.isArray(mutation.changes.dropoffs)) {
    // Update Locations in place, keyed by ID. Deleting and re-inserting them would
    // cascade-delete their POD documents (delivery_documents.dropoff_id ON DELETE CASCADE).
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const { data: currentStops } = await supabase
      .from("delivery_dropoffs")
      .select("id, pod_submitted")
      .eq("delivery_id", mutation.deliveryId);
    const currentById = new Map(
      ((currentStops ?? []) as { id: string; pod_submitted: boolean | null }[]).map((row) => [row.id, row]),
    );
    const incoming = mutation.changes.dropoffs as any[];
    const keptIds = new Set<string>();
    const rows = incoming.map((d: any, idx: number) => {
      const id = typeof d.id === "string" && uuidPattern.test(d.id) ? d.id : crypto.randomUUID();
      keptIds.add(id);
      const existing = currentById.get(id);
      return {
        id,
        delivery_id: mutation.deliveryId,
        sequence_number: idx + 1,
        store_name: d.storeName ?? "",
        destination_area: d.destinationArea ?? "",
        dropoff_count: Math.max(1, Number(d.dropoffCount) || 1),
        entry_fee: d.entryFee ?? null,
        entry_fee_status: d.entryFeeStatus ?? "confirmed",
        // Only an actual upload (/api/deliveries/documents) sets a POD; an edit may clear one.
        pod_submitted: Boolean(existing?.pod_submitted) && d.podSubmitted !== false,
        supporting_docs_complete: Boolean(d.supportingDocsComplete),
        document_ref: d.documentRef ?? "",
      };
    });
    const removedIds = [...currentById.keys()].filter((id) => !keptIds.has(id));
    if (removedIds.length > 0) {
      const { error: removeError } = await supabase.from("delivery_dropoffs").delete().in("id", removedIds);
      if (removeError) {
        return NextResponse.json(
          { ok: false, code: "DROPOFF_SYNC_FAILED", message: `Locations could not be updated: ${removeError.message}` },
          { status: 500 },
        );
      }
    }
    if (rows.length > 0) {
      const { error: upsertError } = await supabase.from("delivery_dropoffs").upsert(rows, { onConflict: "id" });
      if (upsertError) {
        return NextResponse.json(
          { ok: false, code: "DROPOFF_SYNC_FAILED", message: `Locations could not be updated: ${upsertError.message}` },
          { status: 500 },
        );
      }
    }
  }

  if (mutation.action === "finalize_financials") {
    recordAuditEntry({
      actorId: auth.actor.id,
      actorEmail: auth.actor.email,
      action: "delivery.financials_finalized",
      entityType: "delivery",
      entityId: mutation.deliveryId,
      summary: `Finalized trip financials for delivery ${mutation.deliveryId}.`,
      changes: { version: mutation.expectedVersion + 1 },
    });
  } else {
    recordAuditEntry({
      actorId: auth.actor.id,
      actorEmail: auth.actor.email,
      action: "delivery.financials_corrected",
      entityType: "delivery",
      entityId: mutation.deliveryId,
      summary: `Audited financial correction: ${mutation.reason}`,
      changes: mutation.changes,
    });
  }

  return NextResponse.json({
    ok: true,
    deliveryId: mutation.deliveryId,
    result: data,
    changedBy: { id: auth.actor.id, email: auth.actor.email, role: auth.actor.role },
  });
}

export async function DELETE(request: Request) {
  const auth = await verifyServerPermission("deliveries:edit");
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, code: auth.code, message: auth.message },
      { status: auth.status },
    );
  }

  // Deletion decisions strictly restricted to Admin & Superadmin
  const isSuperadminOrAdmin =
    auth.actor.isSuperadmin ||
    auth.actor.role === "admin" ||
    auth.actor.roles.includes("admin");
  if (!isSuperadminOrAdmin) {
    return NextResponse.json(
      {
        ok: false,
        code: "FORBIDDEN",
        message: "Only System Administrators and Superadmins are authorized to make delivery deletion decisions.",
      },
      { status: 403 },
    );
  }

  const { searchParams } = new URL(request.url);
  const deliveryId = searchParams.get("id");
  const isBrowserLocal = searchParams.get("browserLocal") === "true";
  const expectedVersionRaw = searchParams.get("expectedVersion");
  const expectedVersion =
    expectedVersionRaw && /^\d+$/.test(expectedVersionRaw) ? Number(expectedVersionRaw) : undefined;
  if (!deliveryId) {
    return NextResponse.json({ ok: false, message: "Delivery ID is required." }, { status: 400 });
  }

  if (!isSupabaseConfigured()) {
    const res = deleteSmallMockDelivery(deliveryId, expectedVersion);
    if (!res.ok && res.error.includes("VERSION_CONFLICT")) {
      return NextResponse.json(
        {
          ok: false,
          code: "VERSION_CONFLICT",
          message: "Version Conflict: This delivery record was modified concurrently by another user. Please refresh and try again.",
        },
        { status: 409 },
      );
    }
    if (!res.ok && !isBrowserLocal) {
      return NextResponse.json({ ok: false, message: res.error }, { status: 404 });
    }

    recordAuditEntry({
      actorId: auth.actor.id,
      actorEmail: auth.actor.email,
      action: "delivery.deleted",
      entityType: "delivery",
      entityId: deliveryId,
      summary: `Deleted delivery record ID ${deliveryId}.`,
      changes: { storage: !res.ok ? "browser-local" : "bundled-mock" },
    });

    return NextResponse.json({ ok: true, message: "Delivery record deleted successfully.", deliveryId, source: !res.ok ? "browser-local" : "bundled-mock" });
  }

  const supabase = await getMutationSupabaseClient();
  if (expectedVersion !== undefined) {
    const { data: currentRow, error: checkError } = await supabase
      .from("deliveries")
      .select("id, version")
      .eq("id", deliveryId)
      .maybeSingle();
    if (!checkError && currentRow && typeof currentRow.version === "number" && currentRow.version !== expectedVersion) {
      return NextResponse.json(
        {
          ok: false,
          code: "VERSION_CONFLICT",
          message: "Version Conflict: This delivery record was modified concurrently by another user. Please refresh and try again.",
        },
        { status: 409 },
      );
    }
  }
  // Delete cascading child records first to satisfy foreign key constraints
  await supabase.from("delivery_dropoffs").delete().eq("delivery_id", deliveryId);
  await supabase.from("delivery_activity").delete().eq("delivery_id", deliveryId);
  await supabase.from("delivery_mutation_requests").delete().eq("delivery_id", deliveryId);
  await supabase.from("delivery_documents").delete().eq("delivery_id", deliveryId);

  const { data: deletedDelivery, error } = await supabase
    .from("deliveries")
    .delete()
    .eq("id", deliveryId)
    .select("id")
    .maybeSingle();
  if (error) {
    if (
      error.message.includes("schema cache") ||
      error.message.includes("does not exist") ||
      error.message.includes("relation")
    ) {
      const res = deleteSmallMockDelivery(deliveryId);
      if (!res.ok && !isBrowserLocal) {
        return NextResponse.json({ ok: false, message: res.error }, { status: 404 });
      }
      recordAuditEntry({
        actorId: auth.actor.id,
        actorEmail: auth.actor.email,
        action: "delivery.deleted",
        entityType: "delivery",
        entityId: deliveryId,
        summary: `Deleted delivery record ID ${deliveryId}.`,
        changes: { storage: !res.ok ? "browser-local" : "bundled-mock" },
      });
      return NextResponse.json({ ok: true, message: "Delivery record deleted successfully.", deliveryId, source: !res.ok ? "browser-local" : "bundled-mock" });
    }
    return NextResponse.json({ ok: false, message: error.message }, { status: 400 });
  }
  if (!deletedDelivery && !isBrowserLocal) {
    const res = deleteSmallMockDelivery(deliveryId);
    if (res.ok) {
      recordAuditEntry({
        actorId: auth.actor.id,
        actorEmail: auth.actor.email,
        action: "delivery.deleted",
        entityType: "delivery",
        entityId: deliveryId,
        summary: `Deleted delivery record ID ${deliveryId}.`,
        changes: { storage: "bundled-mock" },
      });
      return NextResponse.json({ ok: true, message: "Delivery record deleted successfully.", deliveryId, source: "bundled-mock" });
    }
    return NextResponse.json({ ok: false, code: "DELIVERY_NOT_FOUND", message: "Delivery record was not found." }, { status: 404 });
  }

  recordAuditEntry({
    actorId: auth.actor.id,
    actorEmail: auth.actor.email,
    action: "delivery.deleted",
    entityType: "delivery",
    entityId: deliveryId,
    summary: `Deleted delivery record ID ${deliveryId}.`,
  });

  return NextResponse.json({ ok: true, message: "Delivery record deleted successfully.", deliveryId });
}
