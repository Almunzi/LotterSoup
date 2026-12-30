import { getFreshAuthenticatedUser } from "../../../lib/auth/session";
import { getSubscriptionAccessForUser } from "../../../lib/billing/access";
import { getSupabaseAdmin } from "../../../lib/billing/supabase-admin";
import { sameOrigin } from "../../../admin/server";
import { pushIdentity, validDevice } from "../../../lib/push";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new Response(null, { status: 403 });
  const user = await getFreshAuthenticatedUser();
  if (!user?.email_confirmed_at) return new Response(null, { status: 401 });
  const payload = await request.json().catch(() => null);
  const db = getSupabaseAdmin();
  if (payload?.action === "key" && (await getSubscriptionAccessForUser(user.id)).allowed) {
    return Response.json({ key: (await pushIdentity()).publicKey });
  }
  const device = payload?.device;
  if (!validDevice(device)) return new Response(null, { status: 400 });
  const devices = () => db.from("push_devices");
  if (payload.action === "disable") {
    const { error } = await devices().delete().eq("user_id", user.id).eq("endpoint", device.endpoint);
    return new Response(null, { status: error ? 503 : 204 });
  }
  if (!(await getSubscriptionAccessForUser(user.id)).allowed) return new Response(null, { status: 403 });
  if (payload.action === "check") {
    const { data, error } = await devices()
      .select("id")
      .eq("endpoint", device.endpoint)
      .eq("user_id", user.id)
      .maybeSingle();
    return Response.json({ enabled: !!data }, { status: error ? 503 : 200 });
  }
  if (payload.action !== "enable") return new Response(null, { status: 400 });
  const { count, error } = await devices()
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id);
  if (error || (count ?? 0) >= 10) return new Response(null, { status: error ? 503 : 429 });
  const { error: failed } = await devices().upsert(
    {
      user_id: user.id,
      endpoint: device.endpoint,
      keys: { auth: device.keys.auth, p256dh: device.keys.p256dh },
      registered_at: new Date().toISOString(),
    },
    { onConflict: "endpoint" },
  );
  return new Response(null, { status: failed ? 503 : 204 });
}
