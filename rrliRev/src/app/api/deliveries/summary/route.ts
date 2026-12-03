import { NextResponse } from "next/server";
import * as z from "zod";

import { verifyServerPermission } from "@/lib/auth/server-session";
import {
  getSmallMockProfitabilitySummary,
  summarizeDeliveryProfitability,
} from "@/features/deliveries/small-mock-repository";
import { parseDeliveryListQuery } from "@/features/deliveries/delivery-query";
import { listDeliveryRecords, type DeliveryLedgerItem } from "@/features/deliveries/server/delivery-repository";
import { isSupabaseConfigured } from "@/lib/config/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const querySchema = z.object({
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
});

export async function GET(request: Request) {
  const auth = await verifyServerPermission("profitability:view");
  if (!auth.ok) {
    return NextResponse.json({ ok: false, code: auth.code, message: auth.message }, { status: auth.status });
  }
  const params = new URL(request.url).searchParams;
  const parsed = querySchema.safeParse({
    dateFrom: params.get("dateFrom"),
    dateTo: params.get("dateTo"),
  });
  if (!parsed.success || (parsed.data.dateFrom && parsed.data.dateTo && parsed.data.dateFrom > parsed.data.dateTo)) {
    return NextResponse.json({ ok: false, code: "INVALID_QUERY", message: "Invalid reporting date range." }, { status: 400 });
  }
  if (!isSupabaseConfigured()) {
    const summary = getSmallMockProfitabilitySummary(parsed.data);
    return NextResponse.json({
      ok: true,
      source: "bundled-mock",
      includedDeliveryIds: summary.deliveryIds,
      summary,
    });
  }
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("delivery_profitability_summary", {
    p_date_from: parsed.data.dateFrom,
    p_date_to: parsed.data.dateTo,
  });
  if (error) {
    if (
      error.message.includes("schema cache") ||
      error.message.includes("does not exist") ||
      error.message.includes("function") ||
      error.message.includes("delivery_profitability_summary")
    ) {
      // The database summary function is not installed: compute the same summary from the
      // live delivery records (never from preview data, which would show fake figures).
      try {
        const records: DeliveryLedgerItem[] = [];
        for (let page = 1; page <= 50; page += 1) {
          const query = parseDeliveryListQuery(
            new URLSearchParams({
              page: String(page),
              pageSize: "1000",
              ...(parsed.data.dateFrom ? { dateFrom: parsed.data.dateFrom } : {}),
              ...(parsed.data.dateTo ? { dateTo: parsed.data.dateTo } : {}),
            }),
          );
          if (!query.ok) throw new Error(query.message);
          const result = await listDeliveryRecords(query.value);
          records.push(...result.items);
          if (page >= result.pageCount) break;
        }
        const summary = summarizeDeliveryProfitability(records, parsed.data);
        return NextResponse.json({ ok: true, source: "live-records", summary });
      } catch (fallbackError) {
        return NextResponse.json(
          {
            ok: false,
            code: "SUMMARY_FAILED",
            message: fallbackError instanceof Error ? fallbackError.message : "Unable to load profitability summary.",
          },
          { status: 500 },
        );
      }
    }
    return NextResponse.json({ ok: false, code: "SUMMARY_FAILED", message: error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true, summary: data });
}
