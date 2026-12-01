import { isSupabaseAdminConfigured, isSupabaseConfigured } from "../config/env.ts";
import { isTestRunner } from "../config/test-mode.ts";

export type BackdatingTicketDomain = "delivery" | "finance";

type TicketLike = {
  id: string;
  status: string;
  requestedBy: {
    username: string;
  };
  createdAt: string;
  updatedAt: string;
};

async function getAdminClient() {
  if (isTestRunner || !isSupabaseConfigured() || !isSupabaseAdminConfigured()) {
    return null;
  }
  try {
    const { createAdminSupabaseClient } = await import("../supabase/server.ts");
    return createAdminSupabaseClient();
  } catch {
    return null;
  }
}

export async function syncTicketsFromSupabase<T extends TicketLike>(
  domain: BackdatingTicketDomain,
  targetMap: Map<string, T>,
): Promise<boolean> {
  const supabase = await getAdminClient();
  if (!supabase) return false;

  try {
    const { data, error } = await supabase
      .from("backdating_tickets")
      .select("payload")
      .eq("domain", domain)
      .order("created_at", { ascending: false });

    if (error || !Array.isArray(data)) {
      return false;
    }

    targetMap.clear();
    for (const row of data) {
      const ticket = row?.payload as T | undefined;
      if (ticket?.id) {
        targetMap.set(ticket.id, ticket);
      }
    }
    return true;
  } catch {
    return false;
  }
}

export async function clearTicketsInSupabase(
  domain: BackdatingTicketDomain,
): Promise<boolean> {
  const supabase = await getAdminClient();
  if (!supabase) return false;

  try {
    const { error } = await supabase
      .from("backdating_tickets")
      .delete()
      .eq("domain", domain);
    return !error;
  } catch {
    return false;
  }
}

export async function upsertTicketToSupabase<T extends TicketLike>(
  domain: BackdatingTicketDomain,
  ticket: T,
): Promise<boolean> {
  const supabase = await getAdminClient();
  if (!supabase) return false;

  try {
    const { error } = await supabase.from("backdating_tickets").upsert(
      {
        id: ticket.id,
        domain,
        status: ticket.status,
        requested_by_username: ticket.requestedBy.username,
        payload: ticket,
        created_at: ticket.createdAt,
        updated_at: ticket.updatedAt,
      },
      { onConflict: "id" },
    );
    return !error;
  } catch {
    return false;
  }
}
