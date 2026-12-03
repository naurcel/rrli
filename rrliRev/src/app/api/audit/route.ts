import { NextResponse } from "next/server";

import {
  listAuditEntriesAsync,
  withCurrentActorUsernames,
} from "@/lib/audit/server-audit-store";
import { verifyServerPermission } from "@/lib/auth/server-session";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: Request) {
  const auth = await verifyServerPermission("users:view");
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, code: auth.code, message: auth.message },
      { status: auth.status },
    );
  }

  const { searchParams } = new URL(request.url);
  const entityType = searchParams.get("entityType");
  const entityId = searchParams.get("entityId");
  const action = searchParams.get("action");
  const search = searchParams.get("q")?.toLowerCase();

  let entries = await withCurrentActorUsernames(await listAuditEntriesAsync());

  if (entityType && entityType !== "all") {
    entries = entries.filter((e) => e.entityType.toLowerCase() === entityType.toLowerCase());
  }
  if (entityId) {
    entries = entries.filter((e) => e.entityId.toLowerCase() === entityId.toLowerCase());
  }
  if (action && action !== "all") {
    entries = entries.filter((e) => e.action.toLowerCase() === action.toLowerCase());
  }
  if (search) {
    entries = entries.filter((e) =>
      [e.actorEmail, e.actorUsername ?? "", e.action, e.entityType, e.entityId, e.summary].some((v) =>
        v.toLowerCase().includes(search),
      ),
    );
  }

  return NextResponse.json(
    { ok: true, entries },
    {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
        "CDN-Cache-Control": "no-store",
        "Vercel-CDN-Cache-Control": "no-store",
        Pragma: "no-cache",
        Expires: "0",
      },
    },
  );
}

// No DELETE handler: audit logs cannot be edited or deleted through the application
// (SRS DR "maintain audit logs" and NFR security). A DELETE request gets 405 from Next.js.
