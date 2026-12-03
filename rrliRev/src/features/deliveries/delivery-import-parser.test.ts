import assert from "node:assert/strict";
import test from "node:test";
import * as XLSX from "xlsx";

import {
  buildDeliveryTripFingerprint,
  generateImportErrorReport,
  generateSampleCsv,
  generateSampleXlsx,
  parseDelimitedText,
  parseDeliveryImport,
  parseXlsxDeliveryImport,
  validateStagedRow,
} from "./delivery-import-parser.ts";
import { canImportAndReviewExcel } from "../../lib/auth/rbac.ts";
import { classifyTruckTemperature, detectExcelCellHighlight } from "./truck-classification.ts";
import { canRoleAccessPath } from "../../lib/auth/route-policy.ts";

test("parseDelimitedText parses CSV correctly including quotes and escaped characters", () => {
  const csv = `Col1,Col2,"Col 3 with, comma","Col 4 with ""escaped"" quotes"\r\nval1,val2,"nested, text","quoted ""value"""`;
  const parsed = parseDelimitedText(csv);

  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0], [
    "Col1",
    "Col2",
    "Col 3 with, comma",
    "Col 4 with \"escaped\" quotes",
  ]);
  assert.deepEqual(parsed[1], [
    "val1",
    "val2",
    "nested, text",
    "quoted \"value\"",
  ]);
});

test("parseDelimitedText auto-detects TSV delimiter", () => {
  const tsv = "Waybill\tClient\tPlate\tRate\nWB-101\tLanders\tCBL-1234\t15000";
  const parsed = parseDelimitedText(tsv);

  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0], ["Waybill", "Client", "Plate", "Rate"]);
  assert.deepEqual(parsed[1], ["WB-101", "Landers", "CBL-1234", "15000"]);
});

test("parseDeliveryImport parses and validates clean CSV data", () => {
  const csv = `Waybill,Delivery Date,Client,Plate Number,Temperature,Revenue,Diesel,Tolls,Driver,Store,Area\nWB-2026-901,2026-11-01,Landers,NGS 4281,-18°C,25000,3500,800,Juan Dela Cruz,Landers Alabang,Muntinlupa`;
  const existing = new Set<string>();

  const result = parseDeliveryImport(csv, existing);
  assert.equal(result.totalGroupedDeliveries, 1);
  assert.equal(result.readyCount, 1);
  assert.equal(result.attentionCount, 0);
  assert.equal(result.duplicateCount, 0);

  const row = result.rows[0];
  assert.equal(row.waybillNumber, "WB-2026-901");
  assert.equal(row.clientName, "Landers");
  assert.equal(row.plateNumber, "NGS 4281");
  assert.equal(row.truckTemperature, "-18°C");
  assert.equal(row.deliveryRate, 25000);
  assert.equal(row.dieselExpenses, 3500);
  assert.equal(row.tollGateExpenses, 800);
  assert.equal(row.driverName, "Juan Dela Cruz");
  assert.equal(row.dropoffs.length, 1);
  assert.equal(row.dropoffs[0]?.storeName, "Landers Alabang");
  assert.equal(row.status, "ready");
});

test("parseDeliveryImport groups multi-stop dropoffs under the same waybill number", () => {
  const csv = `Waybill,Delivery Date,Client,Plate Number,Temperature,Revenue,Store,Area,Entry Fee
WB-MULTI-01,2026-11-02,Landers,NGS 4281,-18°C,28000,Landers Balintawak,Quezon City,150
WB-MULTI-01,2026-11-02,Landers,NGS 4281,-18°C,28000,Landers Otis,Manila,100
WB-MULTI-01,2026-11-02,Landers,NGS 4281,-18°C,28000,Landers BGC,Taguig,200`;

  const result = parseDeliveryImport(csv, new Set());
  assert.equal(result.totalRawRows, 3);
  assert.equal(result.totalGroupedDeliveries, 1);
  assert.equal(result.readyCount, 1);

  const grouped = result.rows[0];
  assert.equal(grouped.waybillNumber, "WB-MULTI-01");
  assert.equal(grouped.dropoffs.length, 3);
  assert.equal(grouped.dropoffs[0]?.storeName, "Landers Balintawak");
  assert.equal(grouped.dropoffs[0]?.entryFee, 150);
  assert.equal(grouped.dropoffs[1]?.storeName, "Landers Otis");
  assert.equal(grouped.dropoffs[1]?.entryFee, 100);
  assert.equal(grouped.dropoffs[2]?.storeName, "Landers BGC");
  assert.equal(grouped.dropoffs[2]?.entryFee, 200);
});

test("parseDeliveryImport flags existing system waybills as duplicates", () => {
  const csv = `Waybill,Delivery Date,Client,Plate Number,Temperature,Revenue,Store,Area\nWB-EXISTING-001,2026-11-01,Landers,NGS 4281,-18°C,22000,Store A,Area A`;
  const existing = new Set(["WB-EXISTING-001"]);

  const result = parseDeliveryImport(csv, existing);
  assert.equal(result.totalGroupedDeliveries, 1);
  assert.equal(result.duplicateCount, 1);
  assert.equal(result.readyCount, 0);

  const row = result.rows[0];
  assert.equal(row.status, "duplicate");
  assert.ok(row.issues.some((i) => i.message.includes("already exists in the system")));
});

test("parseDeliveryImport flags rows with missing required fields or pre-2024 dates", () => {
  const csv = `Waybill,Delivery Date,Client,Plate Number,Temperature,Revenue,Store,Area
,2026-11-01,Landers,NGS 4281,-18°C,20000,Store A,Area A
WB-BAD-DATE,2023-12-31,Landers,NGS 4281,-18°C,20000,Store B,Area B
WB-ZERO-RATE,2026-11-01,Landers,NGS 4281,-18°C,0,Store C,Area C`;

  const result = parseDeliveryImport(csv, new Set());
  assert.equal(result.totalGroupedDeliveries, 3);
  assert.equal(result.readyCount, 0);
  assert.equal(result.attentionCount, 3);

  // Missing waybill
  assert.ok(result.rows[0].issues.some((i) => i.field === "waybillNumber"));
  // Date before 2024
  assert.ok(result.rows[1].issues.some((i) => i.field === "deliveryDate"));
  // Zero revenue
  assert.ok(result.rows[2].issues.some((i) => i.field === "deliveryRate"));
});

test("validateStagedRow allows fixing an invalid row interactively", () => {
  const invalidRow = {
    id: "test-row-1",
    rowNumber: 2,
    waybillNumber: "",
    deliveryDate: "2026-11-01",
    clientName: "Landers",
    plateNumber: "NGS 4281",
    truckType: "6-Wheeler" as const,
    truckOwnership: "Owned" as const,
    truckTemperature: "-18°C" as const,
    origin: "Depot",
    distanceKm: 50,
    fuelRate: 85,
    deliveryRate: 0,
    totalExpenses: null,
    dieselExpenses: null,
    tollGateExpenses: null,
    tollGateBreakdown: "",
    driverDailyRate: null,
    driverAllowance: null,
    driverName: null,
    helperDailyRate: null,
    helperAllowance: null,
    helperName: null,
    otherExpenses: null,
    dropoffs: [{ storeName: "Store 1", destinationArea: "Manila", entryFee: null }],
    status: "needs_attention" as const,
    issues: [],
  };

  const initialCheck = validateStagedRow(invalidRow, new Set());
  assert.equal(initialCheck.status, "needs_attention");
  assert.equal(initialCheck.issues.length, 2); // missing waybill, zero rate

  // Correct the fields
  const correctedRow = {
    ...invalidRow,
    waybillNumber: "WB-FIXED-001",
    deliveryRate: 21500,
  };

  const fixedCheck = validateStagedRow(correctedRow, new Set());
  assert.equal(fixedCheck.status, "ready");
  assert.equal(fixedCheck.issues.length, 0);
});

test("generateSampleCsv produces valid CSV template", () => {
  const template = generateSampleCsv();
  assert.ok(template.includes("Waybill Number"));
  assert.ok(template.includes("Delivery Date"));
  assert.ok(template.includes("Store Name"));

  const parsed = parseDeliveryImport(template, new Set());
  assert.ok(parsed.readyCount >= 2);
  assert.equal(parsed.attentionCount, 0);
});

test("generateImportErrorReport formats CSV with error breakdown", () => {
  const staged = [
    {
      id: "r1",
      rowNumber: 2,
      waybillNumber: "WB-DUP-01",
      deliveryDate: "2026-11-01",
      clientName: "Client A",
      plateNumber: "PLT 101",
      truckType: "6-Wheeler" as const,
      truckOwnership: "Owned" as const,
      truckTemperature: "-18°C" as const,
      origin: "Depot",
      distanceKm: 50,
      fuelRate: 85,
      deliveryRate: 20000,
      totalExpenses: 5000,
      dieselExpenses: null,
      tollGateExpenses: null,
      tollGateBreakdown: "",
      driverDailyRate: null,
      driverAllowance: null,
      driverName: null,
      helperDailyRate: null,
      helperAllowance: null,
      helperName: null,
      otherExpenses: null,
      dropoffs: [{ storeName: "Store A", destinationArea: "Area A", entryFee: null }],
      status: "duplicate" as const,
      issues: [{ field: "waybillNumber", message: "Duplicate" }],
    },
  ];

  const report = generateImportErrorReport(staged, {
    batchName: "Test Batch",
    committedCount: 0,
    committedWaybills: [],
    duplicateCount: 1,
    duplicateWaybills: ["WB-DUP-01"],
    errors: [],
  });

  assert.ok(report.includes("WB-DUP-01"));
  assert.ok(report.includes("DUPLICATE_SKIPPED"));
});

test("Operations and Admin roles have full authorization to import deliveries", () => {
  assert.equal(canImportAndReviewExcel("operations"), true);
  assert.equal(canImportAndReviewExcel("admin"), true);
  assert.equal(canRoleAccessPath("operations", "/deliveries/import"), true);
  assert.equal(canRoleAccessPath("operations", "/api/deliveries/import"), true);
});

test("generateSampleXlsx and parseXlsxDeliveryImport successfully roundtrip Excel spreadsheets", () => {
  const xlsxBytes = generateSampleXlsx();
  assert.ok(xlsxBytes.length > 500, "XLSX binary should be generated");

  const result = parseXlsxDeliveryImport(xlsxBytes);
  assert.equal(result.errors.length, 0);
  assert.ok(result.totalGroupedDeliveries >= 4, "Should parse at least 4 sample deliveries");
  assert.ok(result.readyCount >= 4, "Sample deliveries should be ready for staging");

  const first = result.rows[0];
  assert.ok(first.waybillNumber.startsWith("WB-2611-"));
  assert.equal(first.status, "ready");
  assert.ok(first.dropoffs.length >= 1);
});

test("Daily Trip Report Excel format parses multi-stop drop-offs, entry fees, client inheritance, and flags missing waybill", () => {
  const dtrRows = [
    ["", "SEPTEMBER 28, 2026 - DAILY TRIP REPORT"],
    [""],
    ["", "NO.", "CLIENT", "DATE", "WAYBILL NUMBER", "PLATE NUMBER", "TRUCK TYPE", "TRUCK TEMP", "ORIGIN", "STORE", "TOLL GATE", "OTHER EXPENSES", "ENTRY FEES", "DRIVER", "", "HELPER", "", "DIESEL", "TOTAL EXPENSE", "RATE", "NET INCOME", "FUEL RATE", "KM", "TOLL PLAZAS"],
    ["", "", "", "", "", "", "", "", "", "", "", "", "", "ALLOWANCE", "DAILY RATE", "ALLOWANCE", "DAILY RATE"],
    ["", 1, "LANDERS", 46293, "6959", "NLB 8295", "2T", "+18", "ARCA LANDERS", "LANDERS ALABANG/LANDERS ARCOVIA", 460, 0, 100, 350, 700, 400, 1200, 1698.23, 4908.23, 9550, 4641.77, 105, 117, "BICUTAN 230", "MCX 230"],
    ["", 2, "", 46293, "", "NKS 2540", "2T", "-18", "GLACIER", "PASAY\nTAGUIG", 200, 0, 50, 350, 700, 200, 600, 1107.33, 3000, 9280, 6280, 104, 119, "SUCAT 77"],
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(dtrRows);
  XLSX.utils.book_append_sheet(wb, ws, "SEPTEMBER 28");
  const bytes = XLSX.write(wb, { bookType: "xlsx", type: "array" });

  const result = parseXlsxDeliveryImport(bytes);
  assert.equal(result.errors.length, 0);
  assert.equal(result.totalGroupedDeliveries, 2);

  // Row 1: Ready with 2 dropoffs split on '/' and entry fee
  const trip1 = result.rows[0];
  assert.equal(trip1.waybillNumber, "6959");
  assert.equal(trip1.clientName, "LANDERS");
  assert.equal(trip1.deliveryDate, "2026-09-28");
  assert.equal(trip1.deliveryRate, 9550);
  assert.equal(trip1.entryFees, 100);
  assert.equal(trip1.dropoffs.length, 2);
  assert.equal(trip1.dropoffs[0].storeName, "LANDERS ALABANG");
  assert.equal(trip1.dropoffs[1].storeName, "LANDERS ARCOVIA");
  assert.ok(trip1.tollGateBreakdown.includes("BICUTAN 230"));
  assert.equal(trip1.status, "ready");

  // Row 2: Inherited client, 2 dropoffs split on '\n', missing waybill flagged as needs_attention
  const trip2 = result.rows[1];
  assert.equal(trip2.clientName, "LANDERS"); // Inherited from row 1
  assert.equal(trip2.dropoffs.length, 2);
  assert.equal(trip2.dropoffs[0].storeName, "PASAY");
  assert.equal(trip2.dropoffs[1].storeName, "TAGUIG");
  assert.equal(trip2.entryFees, 50);
  assert.equal(trip2.status, "needs_attention");
  assert.ok(trip2.issues.some((i) => i.field === "waybillNumber"));
});

test("parseDeliveryImport captures operational notes and remarks columns", () => {
  const csv = `Waybill,Delivery Date,Client,Plate Number,Revenue,Driver,Store,Area,Remarks\nWB-2026-999,2026-11-03,Landers,NGS 4281,28000,Juan Dela Cruz,Landers Otis,Manila,Night delivery schedule requested`;
  const result = parseDeliveryImport(csv, new Set());

  assert.equal(result.totalGroupedDeliveries, 1);
  assert.equal(result.rows[0].waybillNumber, "WB-2026-999");
  assert.equal(result.rows[0].notes, "Night delivery schedule requested");
});

test("parseDeliveryImport correctly distinguishes Owned vs Subcontracted trucks and computes completion status", () => {
  const dtrRows = [
    ["", "OCTOBER 15, 2026 - DAILY TRIP REPORT"],
    [""],
    ["", "NO.", "CLIENT", "DATE", "WAYBILL NUMBER", "PLATE NUMBER", "TRUCK TYPE", "TRUCK TEMP", "ORIGIN", "STORE", "TOLL GATE", "OTHER EXPENSES", "ENTRY FEES", "DRIVER", "", "HELPER", "", "DIESEL", "TOTAL EXPENSE", "RATE", "NET INCOME", "FUEL RATE", "KM"],
    ["", "", "", "", "", "", "", "", "", "", "", "", "", "ALLOWANCE", "DAILY RATE", "ALLOWANCE", "DAILY RATE"],
    // Row 1: Owned truck (NLB 8295) with full breakdown
    ["", 1, "LANDERS", 46310, "WB-OWNED-01", "NLB 8295", "6W", "-18", "CENTRAL", "STORE A", 500, 0, 100, 300, 700, 200, 500, 2000, 4300, 12000, 7700, 85, 100],
    // Row 2: Subcontracted truck (NGB 3914) with total expense only, no diesel/driver rate
    ["", 2, "LANDERS", 46310, "WB-SUBCON-01", "NGB 3914", "4W", "-18", "CENTRAL", "STORE B", "-", 0, 0, "-", "-", "-", "-", "-", 3500, 8000, 4500, 85, 80],
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(dtrRows);
  XLSX.utils.book_append_sheet(wb, ws, "OCTOBER 15");
  const bytes = XLSX.write(wb, { bookType: "xlsx", type: "array" });

  const result = parseXlsxDeliveryImport(bytes);
  assert.equal(result.errors.length, 0);
  assert.equal(result.totalGroupedDeliveries, 2);

  // Row 1: Owned
  const ownedRow = result.rows[0];
  assert.equal(ownedRow.waybillNumber, "WB-OWNED-01");
  assert.equal(ownedRow.truckOwnership, "Owned");
  assert.equal(ownedRow.dieselExpenses, 2000);
  assert.equal(ownedRow.expectedCompletionStatus, "Completed");

  // Row 2: Subcontracted
  const subconRow = result.rows[1];
  assert.equal(subconRow.waybillNumber, "WB-SUBCON-01");
  assert.equal(subconRow.truckOwnership, "Subcontracted");
  assert.equal(subconRow.totalExpenses, 3500);
  assert.equal(subconRow.dieselExpenses, null);
  assert.equal(subconRow.driverDailyRate, null);
  assert.equal(subconRow.expectedCompletionStatus, "Completed");
  assert.equal(subconRow.status, "ready");

  // Summary counts
  assert.equal(result.ownedCount, 1);
  assert.equal(result.subconCount, 1);
  assert.equal(result.readyCount, 2);
  assert.equal(result.autoCompletedCount, 2);
});

test("Missing waybills matching existing or in-batch deliveries are flagged as duplicates instead of generating new waybills", () => {
  const existingFp = buildDeliveryTripFingerprint({
    deliveryDate: "2026-11-02",
    plateNumber: "CBC 5519",
    clientName: "Vanguard",
    deliveryRate: 19500,
    dropoffs: [{ storeName: "Vanguard Pasig Hub" }],
  });
  assert.ok(existingFp);
  const existingTripFingerprints = new Map<string, string>([[existingFp, "WB-2611-9003"]]);

  const csv = [
    "Delivery Date,Waybill Number,Client Name,Truck Plate,Revenue,Store Name,Destination Area",
    // Row 1: Missing waybill, matches existing system record WB-2611-9003
    "2026-11-02,,Vanguard,CBC 5519,19500,Vanguard Pasig Hub,Pasig City",
    // Row 2: Has waybill, distinct new trip
    "2026-11-03,WB-2611-9010,Landers,NGS 4281,24000,Landers Otis,Manila",
    // Row 3: Missing waybill, duplicates Row 2 within the same batch
    "2026-11-03,,Landers,NGS 4281,24000,Landers Otis,Manila",
    // Row 4: Missing waybill, genuinely new trip (different store) -> needs_attention for auto-fill
    "2026-11-03,,Landers,NGS 4281,24000,Landers Alabang,Muntinlupa",
  ].join("\n");

  const result = parseDeliveryImport(csv, new Set(["WB-2611-9003"]), existingTripFingerprints);
  assert.equal(result.totalGroupedDeliveries, 4);

  assert.equal(result.rows[0].waybillNumber, "");
  assert.equal(result.rows[0].status, "duplicate");
  assert.ok(result.rows[0].issues[0]?.message.includes("WB-2611-9003"));

  assert.equal(result.rows[1].status, "ready");

  assert.equal(result.rows[2].waybillNumber, "");
  assert.equal(result.rows[2].status, "duplicate");

  assert.equal(result.rows[3].waybillNumber, "");
  assert.equal(result.rows[3].status, "needs_attention");
});

test("Truck Temperature Classification: centralized thresholds classify Freezer, Chilled, Dry, and flag out-of-range", () => {
  assert.equal(classifyTruckTemperature(-18).classification, "Freezer");
  assert.equal(classifyTruckTemperature(-25).classification, "Freezer");
  assert.equal(classifyTruckTemperature(-15).classification, "Freezer");
  assert.equal(classifyTruckTemperature(5).classification, "Chilled");
  assert.equal(classifyTruckTemperature(0).classification, "Chilled");
  assert.equal(classifyTruckTemperature(8).classification, "Chilled");
  assert.equal(classifyTruckTemperature(18).classification, "Dry");
  assert.equal(classifyTruckTemperature(15).classification, "Dry");
  assert.equal(classifyTruckTemperature(25).classification, "Dry");

  const outOfRange = classifyTruckTemperature(11);
  assert.equal(outOfRange.classification, "Unknown");
  assert.equal(outOfRange.outOfRange, true);

  const missing = classifyTruckTemperature(null);
  assert.equal(missing.classification, "Unknown");
  assert.equal(missing.outOfRange, false);
});

test("DTR Excel Import: yellow/blue cell highlight detection, uncertain unhighlighted ownership, and 2ND TRIP support", () => {
  // SheetJS cell fill highlight detection (used by parseDailyTripReportTable when reading real Excel styles)
  assert.equal(detectExcelCellHighlight({ t: "s", v: "YLW 1001", s: { fill: { fgColor: { rgb: "FFFF00" } } } } as XLSX.CellObject), "yellow");
  assert.equal(detectExcelCellHighlight({ t: "s", v: "BLU 2002", s: { fill: { fgColor: { rgb: "4472C4" } } } } as XLSX.CellObject), "blue");
  assert.equal(detectExcelCellHighlight({ t: "s", v: "UNC 3003" } as XLSX.CellObject), "none");

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ["DAILY TRIP REPORT - NOVEMBER 25, 2026"],
    [
      "PLATE #",
      "OWNERSHIP",
      "CLIENT",
      "TEMP",
      "DRIVER",
      "HELPER",
      "WAYBILL",
      "DESTINATION",
      "RATE",
      "DIESEL",
      "TOLL GATE",
      "ENTRY FEE",
      "DRV RATE",
      "HLP RATE",
      "OTHER EXPENSES",
    ],
    ["YLW 1001", "", "Vanguard", "-18", "Juan Dela Cruz", "Pedro Santos", "WB-1001", "Pasig", 15000, 1100, 200, 0, 700, 500, ""],
    ["BLU 2002", "Subcontracted", "Landers", "+5", "Mark Reyes", "Leo Cruz", "WB-2002", "Makati", 18000, "", "", "", "", "", ""],
    ["UNC 3003", "", "Metro", "+18", "Alex Diaz", "Sam Lim", "WB-3003", "Taguig", 12000, "", "", "", "", "", ""],
    ["YLW 1001", "", "Vanguard", "-18", "Juan Dela Cruz", "Pedro Santos", "WB-1002", "Quezon City", 14000, 1200, 300, 0, 700, 500, "2ND TRIP"],
  ]);

  XLSX.utils.book_append_sheet(wb, ws, "2026-11-25");
  const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;

  const result = parseXlsxDeliveryImport(buffer);
  assert.equal(result.rows.length, 4);

  const [rowOwned, rowSubcon, rowUncertain, rowSecondTrip] = result.rows;
  assert.equal(rowOwned.truckOwnership, "Owned");
  assert.equal(rowOwned.storageClassification, "Freezer");

  assert.equal(rowSubcon.truckOwnership, "Subcontracted");
  assert.equal(rowSubcon.storageClassification, "Chilled");

  // SRS v2.1 FR-016: no ownership evidence on an unregistered plate defaults to Subcontracted.
  assert.equal(rowUncertain.ownershipUncertain, false);
  assert.equal(rowUncertain.truckOwnership, "Subcontracted");
  assert.equal(rowUncertain.storageClassification, "Dry");

  assert.equal(rowSecondTrip.isSecondTrip, true);
  assert.equal(rowSecondTrip.tripNumber, 2);
  assert.notEqual(
    buildDeliveryTripFingerprint({
      deliveryDate: rowOwned.deliveryDate,
      clientName: rowOwned.clientName,
      plateNumber: rowOwned.plateNumber,
      deliveryRate: rowOwned.deliveryRate,
      tripNumber: rowOwned.tripNumber,
      dropoffs: rowOwned.dropoffs,
    }),
    buildDeliveryTripFingerprint({
      deliveryDate: rowSecondTrip.deliveryDate,
      clientName: rowSecondTrip.clientName,
      plateNumber: rowSecondTrip.plateNumber,
      deliveryRate: rowSecondTrip.deliveryRate,
      tripNumber: rowSecondTrip.tripNumber,
      dropoffs: rowSecondTrip.dropoffs,
    }),
  );
});

test("owned-truck import: a blank expense cell is unknown, so the delivery is incomplete (never zero)", () => {
  const header = "Delivery Date,Waybill Number,Client Name,Truck Plate,Ownership,Temperature,Delivery Rate,Diesel,Tolls,Driver Rate,Driver Allowance,Helper Rate,Helper Allowance,Other Expenses,Store Name,Destination Area,Entry Fee";
  const full = "2026-12-01,WB-BLANK-1,Landers,OWN 1001,Owned,4,20000,3000,500,900,300,700,200,0,Store A,Pasig,100";
  const blankToll = "2026-12-01,WB-BLANK-2,Landers,OWN 1001,Owned,4,20000,3000,,900,300,700,200,0,Store B,Pasig,100";
  const blankFee = "2026-12-01,WB-BLANK-3,Landers,OWN 1001,Owned,4,20000,3000,500,900,300,700,200,0,Store C,Pasig,";
  const result = parseDeliveryImport([header, full, blankToll, blankFee].join("\n"));
  const byWaybill = Object.fromEntries(result.rows.map((row) => [row.waybillNumber, row]));
  assert.equal(byWaybill["WB-BLANK-1"].expectedCompletionStatus, "Completed", "All amounts known");
  assert.equal(byWaybill["WB-BLANK-2"].tollGateExpenses, null, "A blank toll is not read as 0");
  assert.equal(byWaybill["WB-BLANK-2"].expectedCompletionStatus, "Incomplete");
  assert.equal(byWaybill["WB-BLANK-3"].expectedCompletionStatus, "Incomplete", "A blank entry fee is unknown");
});

test("DTR Excel Import: reads crew pay under DRIVER/HELPER group headers, crew names, '-' as zero, and sheets without a WAYBILL column", () => {
  const groupSub = (allowCol: number) => {
    const row: unknown[] = [];
    row[allowCol] = "ALLOWANCE";
    row[allowCol + 1] = "DAILY RATE";
    row[allowCol + 2] = "ALLOWANCE";
    row[allowCol + 3] = "DAILY RATE";
    return row;
  };

  // NOVEMBER 25 layout: WAYBILL column, crew name columns, a merged "2ND TRIP" note.
  const nov25 = XLSX.utils.aoa_to_sheet([
    ["REDEEMED ROUTE LOGSITICS INC."],
    ["NOVEMBER 25, 2026 - DAILY TRIP REPORT"],
    ["NO.", "CLIENT", "DATE", "WAYBILL NUMBER", "PLATE NUMBER", "DRIVER", "HELPER", "TRUCK TYPE", "TRUCK TEMP", "ORIGIN", "STORE", "TOLL GATE", "OTHER EXPENSES", "ENTRY FEES", "DRIVER", "", "HELPER", "", "DIESEL", "TOTAL EXPENSE", "RATE", "NET INCOME", "FUEL RATE"],
    groupSub(14),
    [1, "LANDERS", 46351, 5978, "NKT 2019", "RUPPUS ANTHONY PHELOS", "SATURNINO GOMEZ", "2T", "-18", "ORCA NORTH CALOOCAN", "LANDERS OTIS", "2ND TRIP", "", "", 350, 372.5, 200, 322.5, "-", 1245, 8550, 7305, "-"],
    [2, "", 46351, 7095, "NKR 3119", "JOBERT TALATAYOD", "JERALD MAPUSAO", "2T", "-18", "ORCA NORTH CALOOCAN", "LANDERS OTIS", 285, "-", "-", 350, 745, 200, 645, 1699.72, 3924.72, 8550, 4625.28, "80.10"],
  ]);

  // NOVEMBER 26 layout: no WAYBILL column, TRUCK TYPE and TRUCK TEMP values swapped,
  // two helpers in one cell.
  const nov26 = XLSX.utils.aoa_to_sheet([
    ["REDEEMED ROUTE LOGSITICS INC."],
    ["NOVEMBER 26, 2026 - DAILY TRIP REPORT"],
    ["NO.", "CLIENT", "DATE", "PLATE NUMBER", "DRIVER", "HELPER", "TRUCK TYPE", "TRUCK TEMP", "ORIGIN", "STORE", "TOLL GATE", "OTHER EXPENSES", "ENTRY FEES", "DRIVER", "", "HELPER", "", "DIESEL", "TOTAL EXPENSE", "RATE", "NET INCOME", "FUEL RATE", "KM"],
    groupSub(13),
    [8, "VANGUARD", 46352, "NKS 2540", "MARIO GUERRERO", "REYMUND SALAS\nEUGENE GORDO", "-18", "2T", "GLACIER SOUTH P1", "MAKATI/MANDA", 919, 50, "-", 385, 745, 570, 1290, 3722, 7681, 9220, 1539, "84.90", ""],
  ]);

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, nov25, "NOVEMBER 25");
  XLSX.utils.book_append_sheet(wb, nov26, "NOVEMBER 26");
  const result = parseXlsxDeliveryImport(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer);
  assert.equal(result.rows.length, 3);
  const [secondTrip, regular, noWaybill] = result.rows;

  // Second trip: the merged note zeroes toll/other/entry, "-" diesel is zero, pay is read.
  assert.equal(secondTrip.isSecondTrip, true);
  assert.equal(secondTrip.tollGateExpenses, 0);
  assert.equal(secondTrip.otherExpenses, 0);
  assert.equal(secondTrip.entryFees, 0);
  assert.equal(secondTrip.dieselExpenses, 0);
  assert.equal(secondTrip.driverAllowance, 350);
  assert.equal(secondTrip.driverDailyRate, 372.5);
  assert.equal(secondTrip.helperAllowance, 200);
  assert.equal(secondTrip.helperDailyRate, 322.5);
  assert.equal(secondTrip.driverName, "RUPPUS ANTHONY PHELOS");
  assert.equal(secondTrip.helperName, "SATURNINO GOMEZ");
  assert.equal(secondTrip.expectedCompletionStatus, "Completed");

  assert.equal(regular.waybillNumber, "7095");
  assert.equal(regular.otherExpenses, 0);
  assert.equal(regular.dieselExpenses, 1699.72);
  assert.equal(regular.driverDailyRate, 745);
  assert.equal(regular.helperDailyRate, 645);
  assert.equal(regular.expectedCompletionStatus, "Completed");

  // A sheet without a WAYBILL column is still read, with the right crew columns.
  assert.equal(noWaybill.deliveryDate, "2026-11-26");
  assert.equal(noWaybill.clientName, "VANGUARD");
  assert.equal(noWaybill.plateNumber, "NKS 2540");
  assert.equal(noWaybill.truckType, result.rows[1].truckType);
  assert.equal(noWaybill.storageClassification, "Freezer");
  assert.equal(noWaybill.tollGateExpenses, 919);
  assert.equal(noWaybill.otherExpenses, 50);
  assert.equal(noWaybill.entryFees, 0);
  assert.equal(noWaybill.driverAllowance, 385);
  assert.equal(noWaybill.driverDailyRate, 745);
  assert.equal(noWaybill.helperAllowance, 570);
  assert.equal(noWaybill.helperDailyRate, 1290);
  assert.equal(noWaybill.dieselExpenses, 3722);
  assert.equal(noWaybill.driverName, "MARIO GUERRERO");
  assert.equal(noWaybill.helperName, "REYMUND SALAS");
  assert.equal(noWaybill.helper2Name, "EUGENE GORDO");
  assert.equal(noWaybill.expectedCompletionStatus, "Completed");
});

test("DTR Excel Import: a truly blank owned-truck cost stays unknown, unlike '-'", () => {
  const ws = XLSX.utils.aoa_to_sheet([
    ["OCTOBER 21, 2026 - DAILY TRIP REPORT"],
    ["NO.", "CLIENT", "DATE", "WAYBILL NUMBER", "PLATE NUMBER", "TRUCK TYPE", "TRUCK TEMP", "ORIGIN", "STORE", "TOLL GATE", "OTHER EXPENSES", "ENTRY FEES", "DRIVER", "", "HELPER", "", "DIESEL", "TOTAL EXPENSE", "RATE"],
    ["", "", "", "", "", "", "", "", "", "", "", "", "ALLOWANCE", "DAILY RATE", "ALLOWANCE", "DAILY RATE"],
    [1, "LANDERS", 46316, 6972, "NLB 8295", "2T", "+18", "ARCA LANDERS STORE", "LANDERS NAGA", "", "-", 100, 3450, 700, 2590, 600, 8294.98, 15734.98, 50000],
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "OCTOBER 21");
  const [row] = parseXlsxDeliveryImport(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer).rows;
  assert.equal(row.tollGateExpenses, null);
  assert.equal(row.otherExpenses, 0);
  assert.equal(row.expectedCompletionStatus, "Incomplete");
});

test("Plate numbers: Philippine format ABC 1234, normalized from common spellings", async () => {
  const { normalizePlateNumber, isValidPlateNumber } = await import("./plate-number.ts");
  assert.equal(normalizePlateNumber("abc1234"), "ABC 1234");
  assert.equal(normalizePlateNumber("CCR-5878"), "CCR 5878");
  assert.equal(normalizePlateNumber(" nkt  2019 "), "NKT 2019");
  assert.equal(isValidPlateNumber("NKT 2019"), true);
  assert.equal(isValidPlateNumber("RMF 867"), false);
  assert.equal(isValidPlateNumber("ANU-B40"), false);
  assert.equal(isValidPlateNumber("AB 12345"), false);

  // An unregistered plate in the wrong format is flagged before it can be registered.
  const csv = [
    "Delivery Date,Waybill Number,Client Name,Truck Plate,Ownership,Delivery Rate,Total Expenses,Store Name",
    "2026-12-02,WB-PLATE-1,Landers,XY 12,Subcontracted,9000,5000,Store A",
    "2026-12-02,WB-PLATE-2,Landers,qwe-4321,Subcontracted,9000,5000,Store B",
  ].join("\n");
  const result = parseDeliveryImport(csv);
  const bad = result.rows.find((r) => r.waybillNumber === "WB-PLATE-1");
  const good = result.rows.find((r) => r.waybillNumber === "WB-PLATE-2");
  assert.ok(bad?.issues.some((i) => i.field === "plateNumber"));
  assert.equal(good?.plateNumber, "QWE 4321");
  assert.ok(!good?.issues.some((i) => i.field === "plateNumber"));
});
