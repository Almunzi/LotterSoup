import "server-only";
import webpush from "web-push";
import { getSupabaseAdmin } from "./billing/supabase-admin";

// Never let a browser turn the worker into an arbitrary HTTP client.
export function validDevice(value: unknown): value is webpush.PushSubscription {
  if (!value || typeof value !== "object") return false;
  const { endpoint, keys } = value as webpush.PushSubscription;
  if (
    typeof endpoint !== "string" ||
    endpoint.length > 2048 ||
    !keys ||
    typeof keys.auth !== "string" ||
    typeof keys.p256dh !== "string" ||
    !/^[\w-]{22}$/.test(keys.auth) ||
    !/^[\w-]{87}$/.test(keys.p256dh)
  )
    return false;
  try {
    const url = new URL(endpoint);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      url.pathname.length > 1 &&
      /^(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)*push\.apple\.com|(?:[a-z0-9-]+\.)*notify\.windows\.com)$/.test(
        url.hostname,
      )
    );
  } catch {
    return false;
  }
}

export async function pushIdentity() {
  const table = () => getSupabaseAdmin().from("push_identity");
  const read = () => table().select("public_key,private_key").eq("singleton", true).maybeSingle();
  let result = await read();
  if (!result.error && !result.data) {
    const keys = webpush.generateVAPIDKeys();
    const { error } = await table().insert({ public_key: keys.publicKey, private_key: keys.privateKey });
    if (error && error.code !== "23505") throw Error("Push unavailable");
    result = await read();
  }
  if (result.error || !result.data) throw Error("Push unavailable");
  return {
    subject: "mailto:team@lotterysoup.com",
    publicKey: result.data.public_key,
    privateKey: result.data.private_key,
  };
}
