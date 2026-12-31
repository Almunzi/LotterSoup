import "server-only";
import sharp from "sharp";
import { createHash } from "node:crypto";
import { fileProblem } from "./publication";
import { plainTextFromHtml, sanitizeMailchimpHtml } from "../lib/mailchimp/sanitize";

export class UploadError extends Error {}

export async function prepareFile(file: File, imageOnly: boolean) {
  const problem = fileProblem(file, imageOnly);
  if (problem) throw new UploadError(problem);
  const input = Buffer.from(await file.arrayBuffer());
  if (!imageOnly && /\.html?$/i.test(file.name)) {
    const html = sanitizeMailchimpHtml(input.toString("utf8")).trim();
    const images = html.match(/<img\b[^>]*>/gi) || [];
    if (!plainTextFromHtml(html).replace(/[\s\u200B-\u200D\uFEFF]|&nbsp;/gi, "") && !images.length)
      throw new UploadError("No readable content found.");
    if (images.some((tag) => !/\ssrc="https:\/\//i.test(tag)))
      throw new UploadError("Use full HTTPS image links or upload a newsletter image.");
    if (/\*\|[^|]*\|\*/.test(html)) throw new UploadError("Remove email merge tags before uploading.");
    return { html, hash: createHash("sha256").update(html).digest("hex") };
  }
  try {
    const image = sharp(input, { limitInputPixels: 40000000, failOn: "error" });
    const meta = await image.metadata();
    if (!["jpeg", "png", "webp"].includes(meta.format || "") || (meta.pages || 1) > 1) throw Error();
    const { data, info } = await image.rotate().webp({ quality: 92 }).toBuffer({ resolveWithObject: true });
    if (data.length > 4200000) throw Error();
    return {
      data,
      width: info.width,
      height: info.height,
      hash: createHash("sha256").update(data).digest("hex"),
    };
  } catch {
    throw new UploadError("Couldn’t read this image. Choose a smaller JPG, PNG or WebP.");
  }
}

export function templateBody(value: string) {
  // These two conditional markers can remain in legacy Mailchimp archives.
  return sanitizeMailchimpHtml(value.replace(/\*\|(?:IFNOT:ARCHIVE_PAGE|END:IF)\|\*/gi, ""), true);
}
