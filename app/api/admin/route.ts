import { randomUUID } from "node:crypto";
import { publisher, sameOrigin } from "../../../admin/server";
import { maxUpload } from "../../../admin/publication";
import { prepareFile, UploadError } from "../../../admin/upload";
import { getSupabaseAdmin } from "../../../lib/billing/supabase-admin";

function fail(error: string, status = 400) {
  return Response.json({ error }, { status });
}

export async function POST(request: Request) {
  if (!sameOrigin(request) || !(await publisher())) return fail("Please sign in as a publisher.", 403);
  if (Number(request.headers.get("content-length")) > maxUpload + 50000)
    return fail("The upload exceeds 4 MB.", 413);
  const form = await request.formData().catch(() => null);
  if (!form) return fail("Check your form and try again.");
  const action = form.get("action");
  const db = getSupabaseAdmin();
  const bucket = db.storage.from("subscriber-art");

  const creating = action === "draft";
  const id = creating ? randomUUID() : String(form.get("id"));
  const version = String(form.get("version") || "");
  if (!/^[a-f\d-]{36}$/.test(id)) return fail("Invalid edition.");
  const edition = db.from("newsletter_issues");
  const changed = () => fail("This draft changed. Refresh and review it before trying again.", 409);
  let oldPath: string | null = null;
  if (!creating) {
    if (!Number.isFinite(Date.parse(version))) return changed();
    const { data, error } = await edition
      .select("block_path")
      .eq("id", id)
      .eq("source", "admin")
      .eq("is_published", false)
      .eq("updated_at", version)
      .maybeSingle();
    if (error || !data) return changed();
    oldPath = data.block_path;
  }
  const draftFilter = { id, source: "admin", is_published: false, updated_at: version };
  const updated_at = new Date().toISOString();
  if (action === "publish") {
    const { data, error } = await edition
      .update({ is_published: true, updated_at })
      .match(draftFilter)
      .select("id")
      .maybeSingle();
    if (error?.code === "23505") return fail("This newsletter and image were already published today.", 409);
    if (error || !data) return changed();
    return Response.json({ id });
  }
  if (action === "discard") {
    const { data, error } = await edition
      .delete()
      .match(draftFilter)
      .select("image_path,block_path")
      .maybeSingle();
    if (error || !data) return changed();
    const files = [data.image_path, data.block_path].filter(Boolean).map((path) => path.slice(1));
    if (files.length) await bucket.remove(files);
    return Response.json({ id });
  }
  if (!creating && action !== "image" && action !== "remove") return fail("Choose a valid action.");
  const title = String(form.get("title") || "").trim();
  const excerpt = String(form.get("excerpt") || "").trim();
  const alt = String(form.get("alt") || "").trim();
  if (creating && (!title || title.length > 120 || excerpt.length > 300))
    return fail("Check the title and summary.");
  if (action === "image" && (!alt || alt.length > 200))
    return fail("Add an image description up to 200 characters.");
  let upload;
  let path = null;
  if (action !== "remove") {
    const file = form.get("file");
    if (!file || typeof file === "string") return fail("Choose a file.");
    try {
      upload = await prepareFile(file, !creating);
    } catch (e) {
      if (e instanceof UploadError) return fail(e.message);
      throw e;
    }
    if (upload.data) {
      path = randomUUID() + ".webp";
      const { error } = await bucket.upload(path, upload.data, { contentType: "image/webp", upsert: false });
      if (error) return fail("Image storage unavailable. Please retry.", 503);
    }
  }
  const storedPath = path ? "/" + path : null;
  const { data, error } =
    creating && upload
      ? await edition.insert({
          id,
          slug: "edition-" + id,
          title,
          excerpt,
          source: "admin",
          image_path: storedPath,
          content_html: upload.html || null,
          image_width: upload.width,
          image_height: upload.height,
          upload_hash: upload.hash,
          is_published: false,
          published_at: updated_at,
          updated_at,
        })
      : await edition
          .update({
            block_path: storedPath,
            block_alt: storedPath ? alt : null,
            block_hash: upload?.hash || null,
            updated_at,
          })
          .match(draftFilter)
          .select("id")
          .maybeSingle();
  if (error || (!creating && !data)) {
    // An ambiguous transport failure may have committed. Keep the object in that case.
    if (path && (!error || /^[0-9A-Z]{5}$/.test(error.code))) await bucket.remove([path]);
    return error ? fail("Could not save. Refresh to check the draft.", 503) : changed();
  }
  if (oldPath) await bucket.remove([oldPath.slice(1)]);
  return Response.json({ id });
}
