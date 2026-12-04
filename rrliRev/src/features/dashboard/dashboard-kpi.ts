/**
 * RouteX Dashboard KPI Calculations & Chart Utilities
 *
 * Implements canonical calculations for:
 * 1. Revenue, merged Expenses (delivery + company), and overall Profit.
 * 2. Top Client calculation by actual delivery revenue (not trip count), with tie and empty-range handling.
 * 3. Human-friendly, evenly spaced Y-axis increments for revenue charts.
 */

import {
  type DeliveryTripRecord,
  isDeliveryCancelled,
  isDeliveryFinanciallyComplete,
  isDeliveryIncomplete,
} from "../deliveries/delivery-domain.ts";
import type { CompanyExpense } from "../finance/company-expense-domain.ts";

export type DashboardTotals = {
  /** Finalized delivery revenue (incomplete deliveries excluded; cancelled ones with known amounts included). */
  deliveryRevenue: number;
  /** Expenses of finalized deliveries. */
  deliveryExpenses: number;
  /** Company Finance Incoming. */
  companyRevenue: number;
  /** Company Finance Outgoing. */
  companyExpenses: number;
  /** Gross Inflow / Revenue = delivery revenue + Company Finance Incoming. */
  totalRevenue: number;
  /** Operating Outflow / Expenses = delivery expenses + Company Finance Outgoing. */
  totalExpenses: number;
  companyNetProfit: number;
  companyProfitMargin: number | null;
  /** Recorded deliveries in the period, cancelled ones included (owner decision 2026-12-04). */
  totalTrips: number;
  completedCount: number;
  incompleteCount: number;
  cancelledCount: number;
  finalizedCount: number;
  /** How many of finalizedCount are cancelled deliveries. */
  finalizedCancelledCount: number;
  totalStops: number;
};

/**
 * Dashboard money totals and counts for the selected period (SRS FR-062 to FR-068,
 * Appendix D.5). Only finalized deliveries contribute money; cancelled ones count when
 * every amount is known (owner decision 2026-12-04).
 */
export function calculateDashboardTotals(
  deliveries: readonly DeliveryTripRecord[],
  companyEntries: readonly Pick<CompanyExpense, "amount" | "transactionType">[],
): DashboardTotals {
  const finalized = deliveries.filter(isDeliveryFinanciallyComplete);
  const active = deliveries.filter((item) => !isDeliveryCancelled(item));
  const deliveryRevenue = finalized.reduce((sum, item) => sum + (item.deliveryRate ?? 0), 0);
  const deliveryExpenses = finalized.reduce((sum, item) => sum + (item.totalExpenses ?? 0), 0);
  const companyRevenue = companyEntries
    .filter((entry) => entry.transactionType === "Incoming")
    .reduce((sum, entry) => sum + entry.amount, 0);
  const companyExpenses = companyEntries
    .filter((entry) => entry.transactionType !== "Incoming")
    .reduce((sum, entry) => sum + entry.amount, 0);
  const totalRevenue = deliveryRevenue + companyRevenue;
  const totalExpenses = deliveryExpenses + companyExpenses;
  const companyNetProfit = totalRevenue - totalExpenses;
  const incompleteCount = active.filter(isDeliveryIncomplete).length;

  return {
    deliveryRevenue,
    deliveryExpenses,
    companyRevenue,
    companyExpenses,
    totalRevenue,
    totalExpenses,
    companyNetProfit,
    companyProfitMargin: totalRevenue > 0 ? (companyNetProfit / totalRevenue) * 100 : null,
    totalTrips: deliveries.length,
    completedCount: active.length - incompleteCount,
    incompleteCount,
    cancelledCount: deliveries.length - active.length,
    finalizedCount: finalized.length,
    finalizedCancelledCount: finalized.filter(isDeliveryCancelled).length,
    totalStops: active.reduce((sum, item) => sum + item.dropoffs.length, 0),
  };
}

export type TopClientSummary = {
  name: string;
  revenue: number;
  tripCount: number;
  /** How many of tripCount are cancelled deliveries. */
  cancelledTripCount: number;
  isTied: boolean;
  tiedCount: number;
  allNames: string;
};

/**
 * Computes the top client by actual delivery revenue within the currently filtered deliveries.
 * Excludes incomplete deliveries and non-positive revenue amounts.
 * Gracefully handles ties and empty date ranges.
 */
export function calculateTopClient(
  deliveries: readonly DeliveryTripRecord[],
): TopClientSummary {
  const clientRevenueMap = new Map<string, { totalRevenue: number; tripCount: number; cancelledTripCount: number }>();

  for (const trip of deliveries) {
    if (
      isDeliveryFinanciallyComplete(trip) &&
      trip.deliveryRate != null &&
      trip.deliveryRate > 0
    ) {
      const clientName = trip.clientName?.trim() || "Unknown Client";
      const existing = clientRevenueMap.get(clientName) ?? { totalRevenue: 0, tripCount: 0, cancelledTripCount: 0 };
      existing.totalRevenue += trip.deliveryRate;
      existing.tripCount += 1;
      if (isDeliveryCancelled(trip)) existing.cancelledTripCount += 1;
      clientRevenueMap.set(clientName, existing);
    }
  }

  if (clientRevenueMap.size === 0) {
    return {
      name: "None",
      revenue: 0,
      tripCount: 0,
      cancelledTripCount: 0,
      isTied: false,
      tiedCount: 0,
      allNames: "None",
    };
  }

  let maxRevenue = 0;
  for (const item of clientRevenueMap.values()) {
    if (item.totalRevenue > maxRevenue) {
      maxRevenue = item.totalRevenue;
    }
  }

  const topClients = [...clientRevenueMap.entries()]
    .filter(([_, data]) => Math.abs(data.totalRevenue - maxRevenue) < 0.001)
    .map(([name, data]) => ({ name, ...data }));

  if (topClients.length === 1) {
    return {
      name: topClients[0].name,
      revenue: topClients[0].totalRevenue,
      tripCount: topClients[0].tripCount,
      cancelledTripCount: topClients[0].cancelledTripCount,
      isTied: false,
      tiedCount: 1,
      allNames: topClients[0].name,
    };
  }

  // Handle tie scenario
  const names = topClients.map((c) => c.name);
  const displayNames =
    names.length <= 2 ? names.join(" & ") : `${names[0]} & ${names.length - 1} others`;
  const totalTrips = topClients.reduce((sum, c) => sum + c.tripCount, 0);

  return {
    name: displayNames,
    revenue: maxRevenue,
    tripCount: totalTrips,
    cancelledTripCount: topClients.reduce((sum, c) => sum + c.cancelledTripCount, 0),
    isTied: true,
    tiedCount: topClients.length,
    allNames: names.join(", "),
  };
}

export type NiceYAxisResult = {
  ceiling: number;
  step: number;
  ticks: number[];
};

/**
 * Calculates human-friendly, evenly spaced Y-axis increments based on actual data range.
 * Avoids awkward decimal increments, excessive empty space, or misleading scales.
 */
export function calculateNiceYAxis(maxVal: number, targetTicks = 4): NiceYAxisResult {
  if (maxVal <= 0) {
    return {
      ceiling: 10_000,
      step: 5_000,
      ticks: [0, 5_000, 10_000],
    };
  }

  const roughStep = maxVal / targetTicks;
  const power = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const fraction = roughStep / power;

  let factor = 1;
  if (fraction <= 1) factor = 1;
  else if (fraction <= 2) factor = 2;
  else if (fraction <= 2.5) factor = 2.5;
  else if (fraction <= 5) factor = 5;
  else factor = 10;

  let step = factor * power;
  // Ensure integer step and reasonable minimum benchmark for currency
  step = Math.max(500, Math.round(step));

  const ceiling = Math.ceil(maxVal / step) * step;
  const count = Math.round(ceiling / step);
  const ticks: number[] = [];

  for (let i = 0; i <= count; i++) {
    ticks.push(Math.round(i * step));
  }

  return { ceiling, step, ticks };
}

/**
 * Merges delivery expenses and company operating expenses without double counting.
 */
export function calculateMergedExpenses(
  deliveryExpenses: number,
  companyExpenses: number,
): number {
  return Math.max(0, deliveryExpenses) + Math.max(0, companyExpenses);
}

/**
 * Calculates dashboard profit and margin from delivery revenue and merged expenses.
 */
export function calculateDashboardProfit(
  revenue: number,
  mergedExpenses: number,
): { profit: number; profitMargin: number | null } {
  const safeRevenue = Math.max(0, revenue);
  const profit = safeRevenue - mergedExpenses;
  const profitMargin = safeRevenue > 0 ? (profit / safeRevenue) * 100 : null;
  return { profit, profitMargin };
}

export type NiceYRangeResult = {
  floor: number;
  ceiling: number;
  step: number;
  ticks: number[];
};

/**
 * Calculates human-friendly Y-axis bounds and increments for datasets that may span
 * positive values, zero, and negative values (such as net loss or negative profits).
 */
export function calculateNiceYRange(
  minVal: number,
  maxVal: number,
  targetTicks = 4,
): NiceYRangeResult {
  if (minVal >= 0) {
    const res = calculateNiceYAxis(maxVal, targetTicks);
    return {
      floor: 0,
      ceiling: res.ceiling,
      step: res.step,
      ticks: res.ticks,
    };
  }

  const spread = Math.max(10_000, maxVal - minVal);
  const roughStep = spread / targetTicks;
  const power = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const fraction = roughStep / power;

  let factor = 1;
  if (fraction <= 1) factor = 1;
  else if (fraction <= 2) factor = 2;
  else if (fraction <= 2.5) factor = 2.5;
  else if (fraction <= 5) factor = 5;
  else factor = 10;

  let step = factor * power;
  step = Math.max(500, Math.round(step));

  const floor = Math.floor(minVal / step) * step;
  const ceiling = Math.max(floor + step * 2, Math.ceil(Math.max(0, maxVal) / step) * step);
  const count = Math.round((ceiling - floor) / step);
  const ticks: number[] = [];

  for (let i = 0; i <= count; i++) {
    ticks.push(Math.round(floor + i * step));
  }

  return { floor, ceiling, step, ticks };
}

export type FinancialTimeSeriesPoint = {
  date: string;
  label?: string;
  granularity?: "day" | "week" | "month" | "custom";
  revenue: number;
  deliveryExpenses: number;
  companyExpenses: number;
  expenses: number;
  profit: number;
  tripCount: number;
  /** How many of tripCount are cancelled deliveries. */
  cancelledTripCount: number;
};

function dateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function addCalendarDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function shortRangeLabel(start: Date, end: Date): string {
  const startLabel = start.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const endLabel = end.toLocaleDateString("en-US", {
    month: start.getMonth() === end.getMonth() ? undefined : "short",
    day: "numeric",
  });
  return start.getTime() === end.getTime() ? startLabel : `${startLabel}–${endLabel}`;
}

/**
 * Aggregates delivery and company financial records into an aligned daily time series.
 * Only financially complete deliveries are counted towards revenue and delivery expenses.
 */
export function buildFinancialTimeSeries(
  deliveries: readonly DeliveryTripRecord[],
  companyExpenses: readonly CompanyExpense[],
  range: {
    startDate: Date | null;
    endDate: Date | null;
    preset?: "all" | "today" | "week" | "month" | "year" | "last7" | "last15" | "last30" | "custom";
  },
): FinancialTimeSeriesPoint[] {
  const deliveryAggregates = new Map<
    string,
    { revenue: number; deliveryExpenses: number; tripCount: number; cancelledTripCount: number }
  >();

  deliveries.forEach((trip) => {
    if (isDeliveryFinanciallyComplete(trip)) {
      const existing = deliveryAggregates.get(trip.deliveryDate) ?? {
        revenue: 0,
        deliveryExpenses: 0,
        tripCount: 0,
        cancelledTripCount: 0,
      };
      existing.revenue += trip.deliveryRate ?? 0;
      existing.deliveryExpenses += trip.totalExpenses ?? 0;
      existing.tripCount += 1;
      if (isDeliveryCancelled(trip)) existing.cancelledTripCount += 1;
      deliveryAggregates.set(trip.deliveryDate, existing);
    }
  });

  const companyIncomeAggregates = new Map<string, number>();
  const companyExpenseAggregates = new Map<string, number>();
  companyExpenses.forEach((exp) => {
    if (exp.transactionType === "Incoming") {
      companyIncomeAggregates.set(
        exp.expenseDate,
        (companyIncomeAggregates.get(exp.expenseDate) ?? 0) + exp.amount,
      );
    } else {
      companyExpenseAggregates.set(
        exp.expenseDate,
        (companyExpenseAggregates.get(exp.expenseDate) ?? 0) + exp.amount,
      );
    }
  });

  const makePoint = (date: string): FinancialTimeSeriesPoint => {
    const deliv = deliveryAggregates.get(date) ?? {
      revenue: 0,
      deliveryExpenses: 0,
      tripCount: 0,
      cancelledTripCount: 0,
    };
    const compInc = companyIncomeAggregates.get(date) ?? 0;
    const compExp = companyExpenseAggregates.get(date) ?? 0;
    const totalRev = deliv.revenue + compInc;
    const totalExp = deliv.deliveryExpenses + compExp;
    return {
      date,
      revenue: totalRev,
      deliveryExpenses: deliv.deliveryExpenses,
      companyExpenses: compExp,
      expenses: totalExp,
      profit: totalRev - totalExp,
      tripCount: deliv.tripCount,
      cancelledTripCount: deliv.cancelledTripCount,
    };
  };

  const sumPoints = (
    points: readonly FinancialTimeSeriesPoint[],
    start: Date,
    granularity: NonNullable<FinancialTimeSeriesPoint["granularity"]>,
    label: string,
  ): FinancialTimeSeriesPoint => ({
    date: dateKey(start),
    label,
    granularity,
    revenue: points.reduce((sum, point) => sum + point.revenue, 0),
    deliveryExpenses: points.reduce((sum, point) => sum + point.deliveryExpenses, 0),
    companyExpenses: points.reduce((sum, point) => sum + point.companyExpenses, 0),
    expenses: points.reduce((sum, point) => sum + point.expenses, 0),
    profit: points.reduce((sum, point) => sum + point.profit, 0),
    tripCount: points.reduce((sum, point) => sum + point.tripCount, 0),
    cancelledTripCount: points.reduce((sum, point) => sum + point.cancelledTripCount, 0),
  });

  if (range.startDate && range.endDate) {
    const days: FinancialTimeSeriesPoint[] = [];
    const cursor = new Date(range.startDate);
    cursor.setHours(0, 0, 0, 0);
    const end = new Date(range.endDate);
    end.setHours(0, 0, 0, 0);

    let step = 0;
    while (cursor <= end && step < 732) {
      const year = cursor.getFullYear();
      const month = String(cursor.getMonth() + 1).padStart(2, "0");
      const day = String(cursor.getDate()).padStart(2, "0");
      const key = `${year}-${month}-${day}`;
      days.push(makePoint(key));
      cursor.setDate(cursor.getDate() + 1);
      step++;
    }
    const preset = range.preset;
    if (preset === "today") {
      return days.map((point) => ({ ...point, granularity: "day" }));
    }

    if (preset === "week") {
      const startDay = range.startDate.getDay();
      const endDay = end.getDay();
      const monday =
        startDay === 1
          ? new Date(range.startDate)
          : addCalendarDays(end, endDay === 0 ? -6 : 1 - endDay);
      monday.setHours(0, 0, 0, 0);

      return Array.from({ length: 7 }, (_, index) => {
        const dayDate = addCalendarDays(monday, index);
        const point = makePoint(dateKey(dayDate));
        const label = dayDate.toLocaleDateString("en-US", { weekday: "short" });
        return {
          ...point,
          label,
          granularity: "day",
        };
      });
    }

    if (preset === "month") {
      const monthStart = new Date(range.startDate.getFullYear(), range.startDate.getMonth(), 1);
      const monthLastDay = new Date(
        range.startDate.getFullYear(),
        range.startDate.getMonth() + 1,
        0,
      );
      const effectiveEnd = end > monthLastDay ? end : monthLastDay;
      const monthDays: FinancialTimeSeriesPoint[] = [];
      const monthCursor = new Date(monthStart);
      while (monthCursor <= effectiveEnd) {
        monthDays.push(makePoint(dateKey(monthCursor)));
        monthCursor.setDate(monthCursor.getDate() + 1);
      }

      const buckets: FinancialTimeSeriesPoint[] = [];
      for (let index = 0; index < monthDays.length; index += 7) {
        const bucketPoints = monthDays.slice(index, index + 7);
        const bucketStart = addCalendarDays(monthStart, index);
        const bucketEnd = addCalendarDays(bucketStart, bucketPoints.length - 1);
        buckets.push(
          sumPoints(bucketPoints, bucketStart, "week", shortRangeLabel(bucketStart, bucketEnd)),
        );
      }
      return buckets;
    }

    if (preset === "year") {
      const year = range.startDate.getFullYear();
      const buckets: FinancialTimeSeriesPoint[] = [];
      for (let monthIndex = 0; monthIndex < 12; monthIndex++) {
        const monthStart = new Date(year, monthIndex, 1);
        const monthEnd = new Date(year, monthIndex + 1, 0);
        const monthPoints: FinancialTimeSeriesPoint[] = [];
        const monthCursor = new Date(monthStart);
        while (monthCursor <= monthEnd) {
          monthPoints.push(makePoint(dateKey(monthCursor)));
          monthCursor.setDate(monthCursor.getDate() + 1);
        }
        const label = monthStart.toLocaleDateString("en-US", { month: "short" });
        buckets.push(sumPoints(monthPoints, monthStart, "month", label));
      }
      return buckets;
    }

    if (preset === "custom") {
      const bucketCount = Math.min(8, days.length);
      return Array.from({ length: bucketCount }, (_, index) => {
        const startIndex = Math.floor((index * days.length) / bucketCount);
        const endIndex = Math.floor(((index + 1) * days.length) / bucketCount);
        const bucketPoints = days.slice(startIndex, endIndex);
        const bucketStart = addCalendarDays(new Date(range.startDate!), startIndex);
        const bucketEnd = addCalendarDays(bucketStart, bucketPoints.length - 1);
        return sumPoints(bucketPoints, bucketStart, "custom", shortRangeLabel(bucketStart, bucketEnd));
      });
    }

    return days.map((point) => ({ ...point, granularity: "day" }));
  }

  const allDates = new Set<string>([
    ...deliveryAggregates.keys(),
    ...companyExpenseAggregates.keys(),
  ]);

  if (allDates.size === 0) return [];

  const sortedDates = Array.from(allDates).sort((a, b) => a.localeCompare(b));
  const earliestParts = sortedDates[0].split("-").map(Number);
  const latestParts = sortedDates[sortedDates.length - 1].split("-").map(Number);
  const earliestDate = new Date(earliestParts[0], earliestParts[1] - 1, earliestParts[2]);
  const latestDate = new Date(latestParts[0], latestParts[1] - 1, latestParts[2]);
  const daySpan = Math.round((latestDate.getTime() - earliestDate.getTime()) / (1000 * 60 * 60 * 24)) + 1;

  // For short spans (<= 14 days), provide a continuous daily series
  if (daySpan <= 14) {
    const days: FinancialTimeSeriesPoint[] = [];
    const cursor = new Date(earliestDate);
    while (cursor <= latestDate) {
      days.push({ ...makePoint(dateKey(cursor)), granularity: "day" });
      cursor.setDate(cursor.getDate() + 1);
    }
    return days;
  }

  // Multi-week span (15 to 90 days): bucket into 7-day intervals for smooth, meaningful financial trends
  if (daySpan <= 90) {
    const allDays: FinancialTimeSeriesPoint[] = [];
    const cursor = new Date(earliestDate);
    while (cursor <= latestDate) {
      allDays.push(makePoint(dateKey(cursor)));
      cursor.setDate(cursor.getDate() + 1);
    }

    const buckets: FinancialTimeSeriesPoint[] = [];
    for (let index = 0; index < allDays.length; index += 7) {
      const bucketPoints = allDays.slice(index, index + 7);
      const bucketStart = addCalendarDays(earliestDate, index);
      const bucketEnd = addCalendarDays(bucketStart, bucketPoints.length - 1);
      buckets.push(
        sumPoints(bucketPoints, bucketStart, "week", shortRangeLabel(bucketStart, bucketEnd)),
      );
    }
    return buckets;
  }

  // Long span (> 90 days): bucket into clean monthly / evenly distributed intervals
  const allDays: FinancialTimeSeriesPoint[] = [];
  const cursor = new Date(earliestDate);
  while (cursor <= latestDate) {
    allDays.push(makePoint(dateKey(cursor)));
    cursor.setDate(cursor.getDate() + 1);
  }

  const bucketCount = Math.min(12, Math.max(6, Math.round(daySpan / 30)));
  return Array.from({ length: bucketCount }, (_, index) => {
    const startIndex = Math.floor((index * allDays.length) / bucketCount);
    const endIndex = Math.floor(((index + 1) * allDays.length) / bucketCount);
    const bucketPoints = allDays.slice(startIndex, endIndex);
    const bucketStart = addCalendarDays(earliestDate, startIndex);
    const bucketEnd = addCalendarDays(bucketStart, bucketPoints.length - 1);
    return sumPoints(bucketPoints, bucketStart, "month", shortRangeLabel(bucketStart, bucketEnd));
  });
}
