import "server-only";
import { getFreshAuthenticatedUser } from "../lib/auth/session";
import { getSupabaseAdmin } from "../lib/billing/supabase-admin";

export async function isPublisher(id: string) {
  const { data, error } = await getSupabaseAdmin()
    .from("publishers")
    .select("user_id")
    .eq("user_id", id)
    .maybeSingle();
  return !error && data?.user_id === id;
}

export async function publisher() {
  const user = await getFreshAuthenticatedUser();
  return user?.email_confirmed_at && (await isPublisher(user.id)) ? user : null;
}

export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const url = new URL(request.url);
  if (!origin || origin === "null") return false;
  return origin === url.origin || origin === url.protocol + "//" + request.headers.get("host");
}

export async function privateImage(path: string) {
  if (!/^\/[a-f0-9-]{36}\.webp$/.test(path)) return new Response(null, { status: 404 });
  const { data, error } = await getSupabaseAdmin().storage.from("subscriber-art").download(path.slice(1));
  if (error || !data) return new Response(null, { status: 404 });
  return new Response(data, {
    headers: {
      "Content-Type": "image/webp",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
