import { randomUUID } from "node:crypto";
import { sanitizeMailchimpHtml } from "../../../lib/mailchimp/sanitize";
import { publisher, sameOrigin } from "../../../admin/server";

import { prepareFile, UploadError } from "../../../admin/upload";
import { getSupabaseAdmin } from "../../../lib/billing/supabase-admin";

function fail(error: string, status = 400) {
  return Response.json({ error }, { status });
}

export async function POST(request: Request) {
  if (!sameOrigin(request) || !(await publisher())) return fail("Please sign in as a publisher.", 403);
  if (Number(request.headers.get("content-length")) > 4_450_000)
    return fail("Choose a smaller image or shorten the newsletter.", 413);
  const form = await request.formData().catch(() => null);
  if (!form) return fail("Check your form and try again.");
  const action = form.get("action");
  if (
    typeof action !== "string" ||
    !["draft", "write", "edit", "remove", "image", "publish", "discard", "review", "restore"].includes(action)
  )
    return fail("Choose a valid action.");

  const writing = action === "write" || action === "edit";
  const creating = action === "draft" || action === "write";
  const published = action === "edit" && form.get("published") === "1";
  const body = form.get("body");
  if (action === "restore") {
    if (typeof body !== "string" || body.length > 500000) return fail("Invalid backup.");
    return Response.json({ html: sanitizeMailchimpHtml(body) });
  }
  if ((action === "review" || writing) && typeof body !== "string") return fail("Enter newsletter content.");

  if (action === "review") {
    try {
      const { html } = await prepareFile(new File([String(body)], "newsletter.html"), false);
      return Response.json({ html });
    } catch (e) {
      if (e instanceof UploadError) return fail(e.message);
      throw e;
    }
  }
  const db = getSupabaseAdmin();
  const bucket = db.storage.from("subscriber-art");
  const id = creating ? randomUUID() : String(form.get("id"));
  const version = String(form.get("version") || "");
  if (!/^[a-f\d-]{36}$/.test(id)) return fail("Invalid edition.");
  const edition = db.from("newsletter_issues");
  const changed = () =>
    fail("This issue changed in another tab. Open the latest version before editing further.", 409);
  let oldPath: string | null = null;
  let imageIssue = false;
  if (!creating) {
    if (!Number.isFinite(Date.parse(version))) return changed();
    const { data, error } = await edition
      .select("block_path,image_path")
      .eq("id", id)
      .eq("source", "admin")
      .eq("is_published", published)
      .eq("updated_at", version)
      .maybeSingle();
    if (error || !data) return changed();
    oldPath = data.block_path;
    imageIssue = !!data.image_path;
  }
  const versionFilter = { id, source: "admin", is_published: published, updated_at: version };
  const timestamp = creating ? Date.now() : Math.max(Date.now(), Date.parse(version) + 1);
  const updated_at = new Date(timestamp).toISOString();
  if (action === "publish") {
    const { data, error } = await edition
      .update({ is_published: true, updated_at })
      .match(versionFilter)
      .select("id")
      .maybeSingle();
    if (error?.code === "23505") return fail("This newsletter and image were already published today.", 409);
    if (error || !data) return changed();
    return Response.json({ id });
  }
  if (action === "discard") {
    const { data, error } = await edition
      .delete()
      .match(versionFilter)
      .select("image_path,block_path")
      .maybeSingle();
    if (error || !data) return changed();
    const files = [data.image_path, data.block_path].filter(Boolean).map((path) => path.slice(1));
    if (files.length) await bucket.remove(files);
    return Response.json({ id });
  }

  const title = String(form.get("title") || "").trim();
  const excerpt = String(form.get("excerpt") || "").trim();
  const alt = String(form.get("alt") || "").trim();
  if ((creating || writing) && (!title || title.length > 120 || excerpt.length > 300))
    return fail("Check the title and summary.");
  const file = form.get("file");
  const addImage = action === "image" || (writing && file instanceof File && !!file.size);
  const removeImage = action === "remove" || (writing && form.get("remove") === "1");
  if (addImage && removeImage) return fail("Choose whether to replace or remove the image.");
  if (addImage && (!alt || alt.length > 200)) return fail("Add an image description up to 200 characters.");
  let upload, content;
  try {
    if (writing && !imageIssue) {
      content = await prepareFile(new File([String(body)], "newsletter.html"), false);
    }
    if (addImage || action === "draft") {
      if (!(file instanceof File)) return fail("Choose a file.");
      upload = await prepareFile(file, addImage);
      if (!addImage) content = upload;
    }
  } catch (e) {
    if (e instanceof UploadError) return fail(e.message);
    throw e;
  }
  let path = null;
  if (upload?.data) {
    path = randomUUID() + ".webp";
    const { error } = await bucket.upload(path, upload.data, { contentType: "image/webp", upsert: false });
    if (error) return fail("Image storage unavailable. Please retry.", 503);
  }
  const storedPath = path ? "/" + path : null;
  const changes = {
    ...(writing || creating ? { title, excerpt } : {}),
    ...(content ? { content_html: content.html || null, upload_hash: content.hash } : {}),
    ...(addImage || removeImage
      ? {
          block_path: storedPath,
          block_alt: storedPath ? alt : null,
          block_hash: upload?.hash || null,
        }
      : {}),
    updated_at,
  };
  const { data, error } = creating
    ? await edition.insert({
        ...changes,
        id,
        slug: "edition-" + id,
        source: "admin",
        image_path: action === "draft" ? storedPath : null,
        image_width: content?.width,
        image_height: content?.height,
        is_published: false,
        published_at: updated_at,
      })
    : await edition.update(changes).match(versionFilter).select("id").maybeSingle();
  if (error || (!creating && !data)) {
    // An ambiguous transport failure may have committed. Keep the object in that case.
    if (path && (!error || /^[0-9A-Z]{5}$/.test(error.code))) await bucket.remove([path]);
    if (error?.code === "23505")
      return fail("This update would duplicate another issue from the same day.", 409);
    return error ? fail("Could not save. Refresh to check the issue.", 503) : changed();
  }
  if (oldPath && (addImage || removeImage)) await bucket.remove([oldPath.slice(1)]);
  return Response.json({ id });
}
