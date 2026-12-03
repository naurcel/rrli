"use client";

import { useEffect, useId, useMemo, useState } from "react";
import type { StagedDeliveryRow } from "@/features/deliveries/delivery-import-parser";
import type { FleetTruck } from "@/features/deliveries/truck-registry";
import type { FleetCrewMember } from "@/features/deliveries/driver-registry";
import { RoundedSelect, type SelectOption } from "@/components/rounded-select";
import { TablePagination } from "@/components/table-pagination";

const STORAGE_CLASSIFICATION_OPTIONS: readonly SelectOption[] = [
  { value: "Freezer", label: "Freezer" },
  { value: "Chilled", label: "Chilled" },
  { value: "Dry", label: "Dry" },
  { value: "Unknown", label: "Unknown" },
];

/** Costs still blank on a row, which keep the imported delivery Incomplete. */
function missingCostLabels(row: StagedDeliveryRow): string[] {
  if (row.truckOwnership === "Subcontracted") {
    return row.totalExpenses == null ? ["subcontractor total"] : [];
  }
  const fields: Array<[keyof StagedDeliveryRow, string]> = [
    ["dieselExpenses", "diesel"],
    ["tollGateExpenses", "toll gate"],
    ["driverAllowance", "driver allowance"],
    ["driverDailyRate", "driver rate"],
    ["helperAllowance", "helper allowance"],
    ["helperDailyRate", "helper rate"],
    ["otherExpenses", "other expenses"],
  ];
  const missing = fields.filter(([key]) => row[key] == null).map(([, label]) => label);
  if (row.entryFees == null && row.dropoffs.some((stop) => stop.entryFee == null)) {
    missing.push("entry fees");
  }
  return missing;
}

type FilterTab = "all" | "ready" | "attention" | "duplicate";

interface ImportStep2ReviewProps {
  stagedRows: StagedDeliveryRow[];
  fileName: string | null;
  missingWaybillCount: number;
  readyCount: number;
  attentionCount: number;
  duplicateCount: number;
  activeTab: FilterTab;
  onActiveTabChange: (tab: FilterTab) => void;
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
  onAutoGenerateMissingWaybills: () => void;
  onReplaceFile: () => void;
  onProceed: () => void;
  visibleRows: StagedDeliveryRow[];
  updateRowField: <K extends keyof StagedDeliveryRow>(
    id: string,
    field: K,
    value: StagedDeliveryRow[K],
  ) => void;
  removeStagedRow: (id: string) => void;
  liveClients: string[];
  liveTrucks: FleetTruck[];
  liveCrew: FleetCrewMember[];
}

export function ImportStep2Review({
  stagedRows,
  fileName,
  missingWaybillCount,
  readyCount,
  attentionCount,
  duplicateCount,
  activeTab,
  onActiveTabChange,
  searchQuery,
  onSearchQueryChange,
  onAutoGenerateMissingWaybills,
  onReplaceFile,
  onProceed,
  visibleRows,
  updateRowField,
  removeStagedRow,
  liveClients,
  liveTrucks,
  liveCrew,
}: ImportStep2ReviewProps) {
  const searchInputId = useId();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const pageCount = Math.max(1, Math.ceil(visibleRows.length / pageSize));

  const clientSelectOptions = useMemo<readonly SelectOption[]>(() => {
    return liveClients.map((client) => ({ value: client, label: client }));
  }, [liveClients]);

  const truckSelectOptions = useMemo<readonly SelectOption[]>(() => {
    return liveTrucks.map((t) => ({
      value: t.plateNumber,
      label: t.plateNumber,
      group: t.ownershipType,
    }));
  }, [liveTrucks]);

  const driverSelectOptions = useMemo<readonly SelectOption[]>(() => {
    return liveCrew
      .filter((c) => c.assignmentType === "Driver")
      .map((c) => ({ value: c.fullName, label: c.fullName }));
  }, [liveCrew]);

  const helperSelectOptions = useMemo<readonly SelectOption[]>(() => {
    return liveCrew
      .filter((c) => c.assignmentType === "Helper")
      .map((c) => ({ value: c.fullName, label: c.fullName }));
  }, [liveCrew]);

  const detectedEntities = useMemo(() => {
    const newTrucks = new Map<
      string,
      {
        plate: string;
        ownership: "Owned" | "Subcontracted";
        temperature: string;
        classification: string;
        uncertain: boolean;
      }
    >();
    const newDrivers = new Set<string>();
    const newHelpers = new Set<string>();
    const newClients = new Set<string>();

    const knownTrucks = new Set(liveTrucks.map((t) => t.plateNumber.replace(/\s+/g, "").toUpperCase()));
    const knownCrew = new Set(liveCrew.map((c) => c.fullName.trim().toLowerCase()));
    const knownClients = new Set(liveClients.map((c) => c.trim().toLowerCase()));

    for (const r of stagedRows) {
      if (r.status === "duplicate") continue;
      const plateKey = r.plateNumber.replace(/\s+/g, "").toUpperCase();
      if (plateKey && !knownTrucks.has(plateKey) && !newTrucks.has(plateKey)) {
        newTrucks.set(plateKey, {
          plate: r.plateNumber.trim().toUpperCase(),
          ownership: r.truckOwnership,
          temperature: r.truckTemperature || "—",
          classification: r.storageClassification || "Unknown",
          uncertain: Boolean(r.ownershipUncertain || r.temperatureUncertain),
        });
      }
      const clientClean = r.clientName.trim();
      if (clientClean && clientClean.toLowerCase() !== "unknown client" && !knownClients.has(clientClean.toLowerCase())) {
        newClients.add(clientClean);
      }
      const driverClean = (r.driverName ?? "").trim();
      if (driverClean && !driverClean.toLowerCase().includes("unknown") && !knownCrew.has(driverClean.toLowerCase())) {
        newDrivers.add(driverClean);
      }
      const helperClean = [r.helperName, r.helper2Name].filter(Boolean).join(", ").trim();
      if (helperClean && !helperClean.toLowerCase().includes("unknown")) {
        for (const part of helperClean.split(/[,/&]/).map((p) => p.trim()).filter(Boolean)) {
          if (!knownCrew.has(part.toLowerCase())) {
            newHelpers.add(part);
          }
        }
      }
    }

    return {
      newTrucks: Array.from(newTrucks.values()),
      newDrivers: Array.from(newDrivers),
      newHelpers: Array.from(newHelpers),
      newClients: Array.from(newClients),
    };
  }, [stagedRows, liveTrucks, liveCrew, liveClients]);

  useEffect(() => {
    setPage(1);
  }, [activeTab, searchQuery, pageSize]);

  useEffect(() => {
    if (page > pageCount) {
      setPage(pageCount);
    }
  }, [page, pageCount]);

  const paginatedRows = useMemo(() => {
    const start = (page - 1) * pageSize;
    return visibleRows.slice(start, start + pageSize);
  }, [visibleRows, page, pageSize]);

  return (
    <section className="records-card" aria-label="Review and Validate Staged Deliveries">
      <div className="records-heading">
        <div>
          <h2>2. Staged Deliveries ({stagedRows.length} trips parsed)</h2>
          <p>
            File: <strong>{fileName}</strong> — Correct any highlighted errors before proceeding.
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          {missingWaybillCount > 0 ? (
            <button
              type="button"
              className="secondary-button"
              onClick={onAutoGenerateMissingWaybills}
              title="Generate waybill IDs for rows that don't have one"
              style={{ color: "#d97706", borderColor: "#f59e0b" }}
            >
              Auto-Fill {missingWaybillCount} Missing Waybills
            </button>
          ) : null}
          <button type="button" className="secondary-button" onClick={onReplaceFile}>
            Replace File
          </button>
          <button
            type="button"
            className="primary-action-button"
            disabled={readyCount === 0}
            onClick={onProceed}
          >
            Proceed to Confirmation ({readyCount} Ready)
          </button>
        </div>
      </div>

      {/* Filter Tabs */}
      <div
        className="delivery-status-tabs"
        role="tablist"
        aria-label="Filter staged rows by validation status"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "all"}
          className={`delivery-status-tab${activeTab === "all" ? " active" : ""}`}
          onClick={() => onActiveTabChange("all")}
        >
          All Deliveries
          <span className="tab-count-badge">{stagedRows.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "ready"}
          className={`delivery-status-tab${activeTab === "ready" ? " active" : ""}`}
          onClick={() => onActiveTabChange("ready")}
        >
          Ready to Import
          <span className="tab-count-badge">{readyCount}</span>
        </button>
        {attentionCount > 0 || activeTab === "attention" ? (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "attention"}
            className={`delivery-status-tab is-incomplete-tab${
              activeTab === "attention" ? " active" : ""
            }`}
            onClick={() => onActiveTabChange("attention")}
          >
            Needs Attention
            <span className="tab-count-badge">{attentionCount}</span>
          </button>
        ) : null}
        {duplicateCount > 0 || activeTab === "duplicate" ? (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "duplicate"}
            className={`delivery-status-tab${activeTab === "duplicate" ? " active" : ""}`}
            onClick={() => onActiveTabChange("duplicate")}
          >
            Duplicates (Skip)
            <span className="tab-count-badge">{duplicateCount}</span>
          </button>
        ) : null}
      </div>

      {/* Newly Detected Entities Summary */}
      {(detectedEntities.newTrucks.length > 0 ||
        detectedEntities.newDrivers.length > 0 ||
        detectedEntities.newHelpers.length > 0 ||
        detectedEntities.newClients.length > 0) && (
        <div
          style={{
            margin: "12px 22px 0",
            padding: "12px 14px",
            borderRadius: "10px",
            border: "1px solid var(--color-border, #e2e8f0)",
            background: "var(--color-surface-subtle, rgba(148, 163, 184, 0.06))",
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
            gap: "12px",
            fontSize: "12px",
          }}
        >
          <div>
            <strong style={{ display: "block", marginBottom: "4px" }}>
              New Trucks ({detectedEntities.newTrucks.length})
            </strong>
            {detectedEntities.newTrucks.length === 0 ? (
              <span style={{ color: "var(--color-text-muted)" }}>All trucks matched</span>
            ) : (
              <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
                {detectedEntities.newTrucks.map((t) => (
                  <span
                    key={t.plate}
                    className={`routex-badge ${t.uncertain ? "tone-warning" : "tone-primary"}`}
                    style={{ fontSize: "10.5px" }}
                  >
                    {t.plate} · {t.ownership === "Owned" ? "Owned" : "Subcon"} · {t.classification} ({t.temperature})
                  </span>
                ))}
              </div>
            )}
          </div>
          <div>
            <strong style={{ display: "block", marginBottom: "4px" }}>
              New Drivers ({detectedEntities.newDrivers.length})
            </strong>
            <span style={{ color: "var(--color-text-secondary)" }}>
              {detectedEntities.newDrivers.length > 0 ? detectedEntities.newDrivers.join(", ") : "None"}
            </span>
          </div>
          <div>
            <strong style={{ display: "block", marginBottom: "4px" }}>
              New Helpers ({detectedEntities.newHelpers.length})
            </strong>
            <span style={{ color: "var(--color-text-secondary)" }}>
              {detectedEntities.newHelpers.length > 0 ? detectedEntities.newHelpers.join(", ") : "None"}
            </span>
          </div>
          <div>
            <strong style={{ display: "block", marginBottom: "4px" }}>
              New Clients ({detectedEntities.newClients.length})
            </strong>
            <span style={{ color: "var(--color-text-secondary)" }}>
              {detectedEntities.newClients.length > 0 ? detectedEntities.newClients.join(", ") : "None"}
            </span>
          </div>
        </div>
      )}

      {/* Quick Search inside staged table */}
      <div className="filters">
        <div className="search-box">
          <input
            id={searchInputId}
            type="search"
            placeholder="Search waybill, client, plate, or stop…"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
          />
        </div>
        {searchQuery ? (
          <button
            type="button"
            className="secondary-button"
            style={{ fontSize: "12px", padding: "6px 12px" }}
            onClick={() => onSearchQueryChange("")}
          >
            Clear Search
          </button>
        ) : null}
        <label
          style={{
            marginLeft: "auto",
            fontSize: "12px",
            color: "var(--color-text-muted)",
            display: "inline-flex",
            alignItems: "center",
            gap: "6px",
          }}
        >
          Rows per page:
          <select
            className="delivery-import-page-size-select"
            value={pageSize}
            onChange={(e) => setPageSize(Number(e.target.value))}
          >
            <option value={10}>10</option>
            <option value={25}>25</option>
            <option value={50}>50</option>
            <option value={100}>100</option>
          </select>
        </label>
      </div>

      {/* Staged Deliveries Table */}
      <div className="table-wrap">
        <table style={{ tableLayout: "fixed", width: "100%", minWidth: "1530px" }}>
          <colgroup>
            <col style={{ width: "195px" }} />
            <col style={{ width: "155px" }} />
            <col style={{ width: "150px" }} />
            <col style={{ width: "165px" }} />
            <col style={{ width: "125px" }} />
            <col style={{ width: "90px" }} />
            <col style={{ width: "110px" }} />
            <col style={{ width: "100px" }} />
            <col style={{ width: "100px" }} />
            <col style={{ width: "160px" }} />
            <col style={{ width: "130px" }} />
            <col style={{ width: "50px" }} />
          </colgroup>
          <thead>
            <tr>
              <th style={{ width: "195px" }}>Status</th>
              <th style={{ width: "155px" }}>Date</th>
              <th style={{ width: "150px" }}>Waybill</th>
              <th style={{ width: "165px" }}>Client</th>
              <th style={{ width: "125px" }}>Plate</th>
              <th style={{ width: "90px" }}>Temp</th>
              <th style={{ width: "110px" }}>Revenue</th>
              <th style={{ width: "100px" }}>Diesel</th>
              <th style={{ width: "100px" }}>Tolls</th>
              <th style={{ width: "200px" }}>Crew &amp; pay</th>
              <th style={{ width: "130px" }}>Stops</th>
              <th style={{ width: "50px" }} aria-label="Row Actions" />
            </tr>
          </thead>
          <tbody>
            {paginatedRows.length === 0 ? (
              <tr>
                <td
                  colSpan={12}
                  style={{
                    textAlign: "center",
                    padding: "36px 16px",
                    color: "var(--color-text-muted)",
                  }}
                >
                  No deliveries matching current filter.
                </td>
              </tr>
            ) : (
              paginatedRows.map((row) => (
                <tr
                  key={row.id}
                  style={{
                    background:
                      row.status === "needs_attention"
                        ? "rgba(239, 68, 68, 0.04)"
                        : row.status === "duplicate"
                          ? "rgba(255, 255, 255, 0.02)"
                          : undefined,
                  }}
                >
                  <td style={{ whiteSpace: "normal", overflow: "hidden", verticalAlign: "top" }}>
                    <div style={{ display: "flex", flexDirection: "column", gap: "3px", maxWidth: "100%" }}>
                      <span
                        className={`pod-status ${
                          row.status === "ready"
                            ? "attached"
                            : row.status === "duplicate"
                              ? "missing"
                              : "pending"
                        }`}
                        style={{ width: "fit-content" }}
                      >
                        {row.status === "ready"
                          ? "Ready"
                          : row.status === "duplicate"
                            ? "Duplicate"
                            : "Needs Attention"}
                      </span>
                      {row.issues.length > 0 ? (
                        <span className="import-row-error-badge">
                          <svg
                            width="10"
                            height="10"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <circle cx="12" cy="12" r="10" />
                            <line x1="12" y1="8" x2="12" y2="12" />
                            <line x1="12" y1="16" x2="12.01" y2="16" />
                          </svg>
                          <span>{row.issues.map((i) => i.message).join(", ")}</span>
                        </span>
                      ) : null}
                      {row.status !== "duplicate" && missingCostLabels(row).length > 0 ? (
                        <span className="import-row-incomplete-note">
                          Incomplete: no {missingCostLabels(row).join(", ")}
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td style={{ overflow: "hidden", verticalAlign: "top" }}>
                    <input
                      type="date"
                      min="2024-01-01"
                      className="import-table-input"
                      value={row.deliveryDate}
                      onChange={(e) => updateRowField(row.id, "deliveryDate", e.target.value)}
                      style={{ width: "100%" }}
                    />
                  </td>
                  <td style={{ overflow: "hidden", verticalAlign: "top" }}>
                    <input
                      type="text"
                      className={`import-table-input${!row.waybillNumber.trim() && row.truckOwnership !== "Subcontracted" ? " has-error" : ""}`}
                      placeholder={row.truckOwnership === "Subcontracted" ? "Provisional" : undefined}
                      value={row.waybillNumber}
                      onChange={(e) => updateRowField(row.id, "waybillNumber", e.target.value)}
                      style={{
                        width: "100%",
                        fontFamily: "var(--font-mono, monospace)",
                        fontWeight: 600,
                      }}
                    />
                  </td>
                  <td style={{ overflow: "hidden", verticalAlign: "top" }}>
                    <RoundedSelect
                      value={row.clientName}
                      options={clientSelectOptions}
                      onChange={(val) => updateRowField(row.id, "clientName", val)}
                      ariaLabel="Client name"
                      placeholder="Select client"
                      emptyMessage="No registered clients"
                      searchable
                      allowCustomValue
                      searchPlaceholder="Search or type client..."
                      className={`import-table-select${!row.clientName.trim() ? " has-error" : ""}`}
                    />
                  </td>
                  <td style={{ overflow: "hidden", verticalAlign: "top" }}>
                    <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                      <RoundedSelect
                        value={row.plateNumber}
                        options={truckSelectOptions}
                        onChange={(val) => {
                          const newPlate = val.toUpperCase();
                          const matched = liveTrucks.find(
                            (t) =>
                              t.plateNumber.replace(/\s+/g, "").toUpperCase() ===
                              newPlate.replace(/\s+/g, ""),
                          );
                          if (matched) {
                            updateRowField(row.id, "plateNumber", newPlate);
                            updateRowField(row.id, "truckOwnership", matched.ownershipType);
                            updateRowField(row.id, "truckType", matched.truckType);
                            if (matched.driverName && !row.driverName) {
                              updateRowField(row.id, "driverName", matched.driverName);
                            }
                            if (matched.helperName && !row.helperName) {
                              updateRowField(row.id, "helperName", matched.helperName);
                            }
                          } else {
                            updateRowField(row.id, "plateNumber", newPlate);
                          }
                        }}
                        ariaLabel="Truck plate number"
                        placeholder="Select truck"
                        emptyMessage="No registered trucks"
                        searchable
                        allowCustomValue
                        searchPlaceholder="Search or type plate..."
                        inputFilter={(raw) => raw.toUpperCase()}
                        className={`import-table-select is-plate-select${!row.plateNumber.trim() ? " has-error" : ""}`}
                      />
                      <div style={{ display: "flex", alignItems: "center", gap: "4px", flexWrap: "wrap" }}>
                        <button
                          type="button"
                          className="routex-badge"
                          title="Click to switch Owned / Subcontracted"
                          onClick={() =>
                            updateRowField(
                              row.id,
                              "truckOwnership",
                              row.truckOwnership === "Owned" ? "Subcontracted" : "Owned",
                            )
                          }
                          style={{
                            fontSize: "9px",
                            width: "fit-content",
                            cursor: "pointer",
                            border: row.ownershipUncertain ? "1px solid #d97706" : "none",
                            color: row.truckOwnership === "Owned" ? "#059669" : "#d97706",
                          }}
                        >
                          {row.ownershipUncertain
                            ? "Confirm?"
                            : row.truckOwnership === "Owned"
                              ? "Owned"
                              : "Subcon"}
                          {row.isNewTruck ? " (New)" : ""}
                        </button>
                        {row.isSecondTrip ? (
                          <span className="routex-badge tone-warning" style={{ fontSize: "9px" }}>
                            2nd Trip
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </td>
                  <td style={{ overflow: "hidden", verticalAlign: "top" }}>
                    <div style={{ display: "flex", flexDirection: "column", gap: "3px" }}>
                      <input
                        type="text"
                        className={`import-table-input${row.temperatureUncertain ? " has-error" : ""}`}
                        value={row.truckTemperature}
                        placeholder="Temp"
                        onChange={(e) => updateRowField(row.id, "truckTemperature", e.target.value)}
                        style={{ width: "100%", textAlign: "center" }}
                      />
                      <RoundedSelect
                        value={row.storageClassification ?? "Unknown"}
                        options={STORAGE_CLASSIFICATION_OPTIONS}
                        onChange={(val) =>
                          updateRowField(
                            row.id,
                            "storageClassification",
                            val as StagedDeliveryRow["storageClassification"],
                          )
                        }
                        ariaLabel="Truck storage classification"
                        className={`import-table-select${row.temperatureUncertain ? " has-error" : ""}`}
                      />
                    </div>
                  </td>
                  <td style={{ overflow: "hidden", verticalAlign: "top" }}>
                    <input
                      type="number"
                      className={`import-table-input${row.deliveryRate <= 0 ? " has-error" : ""}`}
                      min="0"
                      value={row.deliveryRate || ""}
                      placeholder="0"
                      onChange={(e) =>
                        updateRowField(row.id, "deliveryRate", Number(e.target.value) || 0)
                      }
                      style={{
                        width: "100%",
                        textAlign: "right",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    />
                  </td>
                  <td style={{ overflow: "hidden", verticalAlign: "top" }}>
                    <input
                      type="number"
                      className="import-table-input"
                      min="0"
                      value={row.dieselExpenses ?? ""}
                      placeholder={row.truckOwnership === "Subcontracted" ? "N/A" : "?"}
                      onChange={(e) =>
                        updateRowField(
                          row.id,
                          "dieselExpenses",
                          e.target.value !== "" ? Number(e.target.value) : null,
                        )
                      }
                      style={{
                        width: "100%",
                        textAlign: "right",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    />
                  </td>
                  <td style={{ overflow: "hidden", verticalAlign: "top" }}>
                    <input
                      type="number"
                      className="import-table-input"
                      min="0"
                      value={row.tollGateExpenses ?? ""}
                      placeholder={row.truckOwnership === "Subcontracted" ? "N/A" : "?"}
                      onChange={(e) =>
                        updateRowField(
                          row.id,
                          "tollGateExpenses",
                          e.target.value !== "" ? Number(e.target.value) : null,
                        )
                      }
                      style={{
                        width: "100%",
                        textAlign: "right",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    />
                  </td>
                  <td style={{ overflow: "hidden", verticalAlign: "top" }}>
                    <div style={{ display: "flex", flexDirection: "column", gap: "3px" }}>
                      <RoundedSelect
                        value={row.driverName ?? ""}
                        options={driverSelectOptions}
                        onChange={(val) =>
                          updateRowField(row.id, "driverName", val.trim() ? val : null)
                        }
                        ariaLabel="Driver"
                        placeholder="Driver"
                        emptyMessage="No registered drivers"
                        searchable
                        allowCustomValue
                        searchPlaceholder="Search or type driver..."
                        className="import-table-select"
                      />
                      <RoundedSelect
                        value={row.helperName ?? ""}
                        options={helperSelectOptions}
                        onChange={(val) =>
                          updateRowField(row.id, "helperName", val.trim() ? val : null)
                        }
                        ariaLabel="Helper"
                        placeholder="Helper"
                        emptyMessage="No registered helpers"
                        searchable
                        allowCustomValue
                        searchPlaceholder="Search or type helper..."
                        className="import-table-select"
                      />
                      <RoundedSelect
                        value={row.helper2Name ?? ""}
                        options={helperSelectOptions}
                        onChange={(val) =>
                          updateRowField(row.id, "helper2Name", val.trim() ? val : null)
                        }
                        ariaLabel="Second helper"
                        placeholder="2nd helper (optional)"
                        emptyMessage="No registered helpers"
                        searchable
                        allowCustomValue
                        searchPlaceholder="Search or type helper..."
                        className="import-table-select"
                      />
                      {row.helper2Name ? (
                        <button
                          type="button"
                          className="import-crew-clear"
                          onClick={() => updateRowField(row.id, "helper2Name", null)}
                        >
                          Remove 2nd helper
                        </button>
                      ) : null}
                      {row.truckOwnership !== "Subcontracted" ? (
                        <div className="import-crew-pay-grid">
                          {(
                            [
                              ["driverAllowance", "Driver allow."],
                              ["driverDailyRate", "Driver rate"],
                              ["helperAllowance", row.helper2Name ? "Helpers allow." : "Helper allow."],
                              ["helperDailyRate", row.helper2Name ? "Helpers rate" : "Helper rate"],
                            ] as const
                          ).map(([field, label]) => (
                            <label key={field} className="import-crew-pay-field">
                              <span>{label}</span>
                              <input
                                type="number"
                                min="0"
                                className={`import-table-input${row[field] == null ? " is-missing" : ""}`}
                                value={row[field] ?? ""}
                                placeholder="?"
                                title={
                                  row.helper2Name && field.startsWith("helper")
                                    ? "Total for both helpers. Leave blank if unknown."
                                    : "Leave blank if unknown."
                                }
                                onChange={(e) =>
                                  updateRowField(row.id, field, e.target.value !== "" ? Number(e.target.value) : null)
                                }
                              />
                            </label>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </td>
                  <td style={{ overflow: "hidden", verticalAlign: "top" }}>
                    <div style={{ maxWidth: "100%" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                        <span className="routex-badge" style={{ fontSize: "10px" }}>
                          {(() => {
                            const totalDrops = row.dropoffs.reduce(
                              (sum, d) => sum + Math.max(1, d.dropoffCount || 1),
                              0,
                            );
                            return totalDrops === row.dropoffs.length
                              ? `${totalDrops} ${totalDrops === 1 ? "Drop-off" : "Drop-offs"}`
                              : `${totalDrops} Drops (${row.dropoffs.length} locs)`;
                          })()}
                        </span>
                      </div>
                      <span
                        style={{
                          display: "block",
                          color: "var(--color-text-muted)",
                          fontSize: "11px",
                          marginTop: "3px",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                        title={row.dropoffs.map((d) => d.storeName).join(", ")}
                      >
                        {row.dropoffs.map((d) => d.storeName).join(", ")}
                      </span>
                    </div>
                  </td>
                  <td style={{ textAlign: "center" }}>
                    <button
                      type="button"
                      className="truck-action-icon-btn danger"
                      aria-label={`Remove row for waybill ${row.waybillNumber}`}
                      title="Remove staged row"
                      onClick={() => removeStagedRow(row.id)}
                    >
                      <svg
                        width="13"
                        height="13"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <line x1="6" y1="6" x2="18" y2="18" />
                        <line x1="18" y1="6" x2="6" y2="18" />
                      </svg>
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {visibleRows.length > 0 ? (
        <TablePagination
          page={page}
          pageCount={pageCount}
          totalItems={visibleRows.length}
          pageSize={pageSize}
          onPageChange={setPage}
          itemLabel="staged trips"
          itemCountInPage={paginatedRows.length}
        />
      ) : null}
    </section>
  );
}
