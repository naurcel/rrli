import { NextResponse } from "next/server";
import * as z from "zod";

import { verifyServerPermission } from "@/lib/auth/server-session";
import { deleteCompanyExpensesBatch } from "@/features/finance/server/company-expense-repository";

const undoFinanceBatchSchema = z.object({
  batchName: z.string().optional(),
  expenseIds: z.array(z.string().trim().min(1)).min(1, "At least one expense ID is required."),
});

export async function POST(request: Request) {
  const auth = await verifyServerPermission("finance:manage");
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, code: auth.code, message: auth.message },
      { status: auth.status },
    );
  }

  const rawBody = await request.json().catch(() => null);
  const parsed = undoFinanceBatchSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid undo payload.",
      },
      { status: 400 },
    );
  }

  const { batchName, expenseIds } = parsed.data;
  const removedCount = await deleteCompanyExpensesBatch(
    expenseIds,
    auth.actor.email,
    batchName,
  );

  return NextResponse.json({
    ok: true,
    removedCount,
  });
}
