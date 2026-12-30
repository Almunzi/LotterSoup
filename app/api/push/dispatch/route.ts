import webpush from "web-push";
import { getSupabaseAdmin } from "../../../../lib/billing/supabase-admin";
import { getSubscriptionAccessForUser } from "../../../../lib/billing/access";
import { pushIdentity, validDevice } from "../../../../lib/push";

export const maxDuration = 60;

export async function POST(request: Request) {
  const token = request.headers
    .get("authorization")
    ?.match(/^Bearer ([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/i)?.[1];
  if (!token) return new Response(null, { status: 401 });
  const db = getSupabaseAdmin();
  const now = new Date();
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/New_York" });
  // Limit offline delivery to the publication day. The final hour is always 23:00–23:59 Eastern.
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/New_York",
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const { data: rows, error } = await db
    .from("push_queue")
    .update({ claimed_at: now.toISOString() })
    .eq("batch", token)
    .is("claimed_at", null)
    .gt("retry_at", now.toISOString())
    .select("device_id,issue_id");
  if (error) return new Response(null, { status: 503 });
  if (!rows?.length) return new Response(null, { status: 401 });
  const vapidDetails = await pushIdentity();
  const { data: issues, error: lookup } = await db
    .from("newsletter_issues")
    .select("id,alert_day,published_at")
    .in(
      "id",
      rows.map((r) => r.issue_id),
    )
    .eq("source", "admin")
    .eq("is_published", true)
    .lte("published_at", now.toISOString());
  if (lookup) return new Response(null, { status: 503 });
  async function send(row: { device_id: string; issue_id: string }) {
    const issue = issues?.find((i) => i.id === row.issue_id);
    const { data: device, error } = await db
      .from("push_devices")
      .select("user_id,endpoint,keys,registered_at")
      .eq("id", row.device_id)
      .maybeSingle();
    if (error) throw Error("Device lookup");
    if (
      issue &&
      issue.alert_day === day.format(new Date()) &&
      device &&
      validDevice(device) &&
      Date.parse(device.registered_at) <= Date.parse(issue.published_at) &&
      (await getSubscriptionAccessForUser(device.user_id)).allowed
    ) {
      try {
        const [hour, minute, second] = clock.format(new Date()).split(":").map(Number);
        const ttl = Math.min(3600, 86400 - (hour * 3600 + minute * 60 + second));
        await webpush.sendNotification(
          device,
          JSON.stringify({
            id: issue.alert_day,
            url: "/app/issues/latest",
          }),
          { vapidDetails, TTL: ttl, timeout: 5000 },
        );
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code !== 410 && code !== 404) throw Error("Push failed");
        await db.from("push_devices").delete().eq("id", row.device_id).eq("endpoint", device.endpoint);
      }
    }
    const { error: failed } = await db
      .from("push_queue")
      .delete()
      .eq("batch", token)
      .eq("issue_id", row.issue_id)
      .eq("device_id", row.device_id);
    if (failed) throw Error("Queue unavailable");
  }
  let failures = 0;
  for (let start = 0; start < rows.length; start += 10) {
    const results = await Promise.allSettled(rows.slice(start, start + 10).map(send));
    failures += results.filter((r) => r.status === "rejected").length;
  }
  if (failures) console.error("Publication alerts awaiting retry", failures);
  return new Response(null, { status: failures ? 503 : 204 });
}
