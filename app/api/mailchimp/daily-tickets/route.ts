import { getSupabaseAdmin } from "../../../../lib/billing/supabase-admin";
import { deliverTickets, inTicketWindow } from "../../../../lib/mailchimp/daily-tickets";
import { dailyDeliveryEnabled } from "../../../../lib/mailchimp/ticket-settings";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const token = request.headers.get("authorization")?.match(/^Bearer ([a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})$/i)?.[1];
  if (!token) return new Response(null, { status: 401 });

  const db = getSupabaseAdmin();
  // Both the date and the delivery mode come from the scheduler. A request
  // can claim its short-lived token only once, even under concurrent retries.
  const { data: job, error } = await db.from("daily_ticket_runs")
    .update({ status: "processing", updated_at: new Date().toISOString() })
    .eq("request_token", token).eq("status", "queued")
    .gte("requested_at", new Date(Date.now() - 300000).toISOString())
    .select("delivery_day,preview").maybeSingle();
  if (error) return new Response(null, { status: 503 });
  if (!job) return new Response(null, { status: 401 });

  async function record(values: Record<string, unknown>) {
    const { error } = await db.from("daily_ticket_runs")
      .update({ ...values, updated_at: new Date().toISOString() })
      .eq("request_token", token).select("status").single();
    if (error) throw Error(error.code === "23505" ? "duplicate_photo" : "record_failed");
  }

  async function eligible() {
    const ids = new Set<string>();
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await db.rpc("daily_ticket_members")
        .order("member_hash").range(offset, offset + 999);
      if (error || !data) throw Error("access_check_failed");
      for (const row of data) ids.add(row.member_hash);
      if (data.length < 1000) return ids;
    }
  }

  try {
    if (!job.preview && (!inTicketWindow(job.delivery_day) || !await dailyDeliveryEnabled())) {
      await record({ status: "skipped", reason: "send_closed" });
    } else {
      await deliverTickets({
        day: job.delivery_day, preview: job.preview, record, eligible, enabled: dailyDeliveryEnabled,
      });
    }
    return new Response(null, { status: 204 });
  } catch (err) {
    const reason = err instanceof Error && /^[a-z_]{1,48}$/.test(err.message) ? err.message : "provider_error";
    // An interrupted send might already have been accepted. Preserve its
    // 'sending' state for manual reconciliation instead of repeating it.
    const { error } = await db.from("daily_ticket_runs")
      .update({ status: "failed", reason, updated_at: new Date().toISOString() })
      .eq("request_token", token).eq("status", "processing");
    console.error("Daily tickets", job.delivery_day, reason, error?.code);
    return new Response(null, { status: 500 });
  }
}
