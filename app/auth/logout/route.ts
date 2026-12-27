import { NextResponse } from "next/server";
import { isTrustedFormOrigin } from "../../../lib/billing/stripe";
import { createSupabaseServerClient } from "../../../lib/supabase/server";

export async function POST(request: Request) {
  if (!isTrustedFormOrigin(request)) return NextResponse.redirect(new URL("/account", request.url), 303);
  const supabase = await createSupabaseServerClient();
  if (request.headers.get("content-type")?.includes("application/x-www-form-urlencoded") ||
      request.headers.get("content-type")?.includes("multipart/form-data")) {
    const sessionId = (await request.formData()).get("session_id");
    if (typeof sessionId === "string" && sessionId.startsWith("cs_")) {
      const { error } = await supabase.auth.signOut({ scope: "local" });
      const url = new URL(error ? "/subscription/success" : "/signup", request.url);
      url.searchParams.set("session_id", sessionId);
      return NextResponse.redirect(url, 303);
    }
  }
  await supabase.auth.signOut();
  return NextResponse.redirect(new URL("/login", request.url), 303);
}
