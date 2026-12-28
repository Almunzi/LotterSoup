import "server-only";
import { getSupabaseAdmin } from "../billing/supabase-admin";

export async function dailyDeliveryEnabled() {
  const { data, error } = await getSupabaseAdmin().from("daily_ticket_settings")
    .select("enabled").eq("id", true).single();
  // Existing deployments may still be awaiting the scheduler migration.
  if (error?.code === "PGRST205") return false;
  if (error) throw Error("settings_unavailable");
  return data.enabled === true;
}

export const dailySubject = "Your daily lottery line up";
export const dailyTitlePrefix = "SpotMe20 Daily Tickets ";
export const ticketTemplate = 10000232;
