import { NextResponse } from "next/server";

import { isValidUserRole } from "@/lib/auth/rbac";
import {
  getAuthenticatedActor,
  ROLE_PREVIEW_COOKIE,
} from "@/lib/auth/server-session";

export async function POST(request: Request) {
  const realActor = await getAuthenticatedActor({ ignoreRolePreview: true });

  if (!realActor) {
    return NextResponse.json(
      {
        ok: false,
        code: "UNAUTHENTICATED",
        message: "You must be logged in to switch roles.",
      },
      { status: 401 },
    );
  }

  const isRealAdmin = realActor.role === "admin" || Boolean(realActor.isSuperadmin);
  if (!isRealAdmin) {
    return NextResponse.json(
      {
        ok: false,
        code: "FORBIDDEN",
        message: "Only administrators can use the role switcher.",
      },
      { status: 403 },
    );
  }

  const body = (await request.json().catch(() => null)) as { role?: unknown } | null;
  const requestedRole = body?.role;

  const cookieBase = {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: process.env.NODE_ENV === "production",
  };

  if (requestedRole === null || requestedRole === "" || requestedRole === "reset") {
    const response = NextResponse.json({ ok: true, previewRole: null });
    response.cookies.set(ROLE_PREVIEW_COOKIE, "", {
      ...cookieBase,
      maxAge: 0,
    });
    return response;
  }

  if (!isValidUserRole(requestedRole)) {
    return NextResponse.json(
      {
        ok: false,
        code: "VALIDATION_ERROR",
        message: "Invalid role specified for role preview.",
      },
      { status: 400 },
    );
  }

  const response = NextResponse.json({ ok: true, previewRole: requestedRole });
  response.cookies.set(ROLE_PREVIEW_COOKIE, requestedRole, {
    ...cookieBase,
    maxAge: 60 * 60 * 12,
  });
  return response;
}
