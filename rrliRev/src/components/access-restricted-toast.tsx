"use client";

import { useEffect } from "react";
import { toast } from "sonner";

export function AccessRestrictedToast() {
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("access") !== "restricted") return;

    toast.error("Access restricted", {
      description: "You do not have permission to view that page.",
    });

    url.searchParams.delete("access");
    const nextUrl = `${url.pathname}${url.searchParams.toString() ? `?${url.searchParams.toString()}` : ""}${url.hash}`;
    window.history.replaceState(null, "", nextUrl);
  }, []);

  return null;
}
