import { publisher, privateImage } from "../../../../admin/server";
import { getSupabaseAdmin } from "../../../../lib/billing/supabase-admin";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await publisher())) return new Response(null, { status: 404 });
  const { id } = await params;
  const { data } = await getSupabaseAdmin()
    .from("newsletter_issues")
    .select("image_path,block_path")
    .eq("id", id)
    .eq("source", "admin")
    .maybeSingle();
  const path = new URL(request.url).searchParams.get("block") === "1" ? data?.block_path : data?.image_path;
  return path ? privateImage(path) : new Response(null, { status: 404 });
}
