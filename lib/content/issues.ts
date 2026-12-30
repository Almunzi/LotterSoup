import "server-only";

import { getSupabaseAdmin } from "../billing/supabase-admin";
import { sanitizeMailchimpHtml } from "../mailchimp/sanitize";

export type NewsletterIssue = {
  slug: string;
  title: string;
  excerpt: string;
  imagePath: string | null;
  blockPath?: string | null;
  blockAlt?: string | null;
  imageWidth: number;
  imageHeight: number;
  contentHtml: string | null;
  thumbnailUrl: string | null;
  source: "local" | "mailchimp" | "admin";
  publishedAt: string;
};

type IssueRow = {
  slug: string;
  title: string;
  excerpt: string;
  image_path: string | null;
  block_path: string | null;
  block_alt: string | null;
  image_width: number;
  image_height: number;
  content_html: string | null;
  thumbnail_url: string | null;
  source: string;
  published_at: string;
};

// Mailchimp's campaign HTML still contains email-only merge fields. Clean
// them at read time so archived editions benefit too, then always sanitize.
function readerHtml(html: string, publishedAt: string) {
  const body = html
    .replace(/^\s*\.?\s*\*\|MC:SUBJECT\|\*/i, "")
    .replace(/<(div|span)\b[^>]*>\s*\*\|MC_PREVIEW_TEXT\|\*[^<]*<\/\1>/i, "")
    .replace(/(?:(?:Having trouble viewing this email\?|\|)\s*)?<a\b[^>]*\shref="\*\|(?:ARCHIVE|UPDATE_PROFILE|UNSUB)\|\*"[^>]*>[\s\S]*?<\/a>/gi, "")
    .replaceAll("*|CURRENT_YEAR|*", publishedAt.slice(0, 4))
    .replaceAll("*|LIST:COMPANY|*", "LotterySoup")
    .replaceAll("*|Member|*", "our subscribers")
    .replace(/\*\|(?:LIST:ADDRESS|LIST:DESCRIPTION|HTML:LIST_ADDRESS_HTML)\|\*/g, "")
    .replace(/Displaying [^<>\n]+\.html\.\s*$/i, "");
  return sanitizeMailchimpHtml(body).trim();
}

// When Mailchimp supplies the full plain-text email instead of preview
// copy, the archive excerpt ends mid-sentence or contains merge fields.
function readerExcerpt(excerpt: string) {
  if (excerpt.length < 300 && !excerpt.includes("*|")) return excerpt;
  const preview = excerpt.replace(/^\.\s+/, "").split("*|")[0].trim();
  return preview.match(/^.*?[.!?](?=\s|$)/)?.[0] || preview;
}

function toIssue(row: IssueRow): NewsletterIssue {
  return {
    slug: row.slug,
    title: row.title,
    excerpt: row.source === "mailchimp" ? readerExcerpt(row.excerpt) : row.excerpt,
    imagePath: row.image_path?.startsWith("/") ? row.image_path : null,
    blockPath: row.block_path,
    blockAlt: row.block_alt,
    imageWidth: row.image_width,
    imageHeight: row.image_height,
    contentHtml: row.content_html ? (row.source === "admin" ? sanitizeMailchimpHtml(row.content_html) : readerHtml(row.content_html, row.published_at)) : null,
    thumbnailUrl: row.thumbnail_url?.startsWith("https://") ? row.thumbnail_url : null,
    source: row.source === "admin" ? "admin" : row.source === "mailchimp" ? "mailchimp" : "local",
    publishedAt: row.published_at,
  };
}

function publishedIssues() {
  return getSupabaseAdmin()
    .from("newsletter_issues")
    .select("slug, title, excerpt, block_path, block_alt, image_path, image_width, image_height, content_html, thumbnail_url, source, published_at")
    .eq("is_published", true)
    .lte("published_at", new Date().toISOString())
    .order("published_at", { ascending: false })
    .order("slug");
}

export async function getPublishedIssues() {
  const { data, error } = await publishedIssues();
  if (error) throw new Error("Unable to load the newsletter archive", {cause:error});
  // Only legacy campaigns have resend copies with different campaign IDs.
  const seen = new Set<string>();
  return (data as IssueRow[]).map(toIssue).filter(issue => {
    if (issue.source !== "mailchimp" || !issue.contentHtml) return true;
    const key = issue.publishedAt.slice(0, 10) + issue.contentHtml;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function getLatestIssue() {
  const {data,error}=await publishedIssues().limit(1).maybeSingle();
  if(error)throw new Error("Unable to load the latest issue",{cause:error});
  return data ? toIssue(data) : null;
}

export async function getPublishedIssue(slug: string) {
  if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))return null;
  const {data,error}=await publishedIssues().eq("slug",slug).maybeSingle();
  if(error)throw new Error("Unable to load the requested issue",{cause:error});
  return data ? toIssue(data) : null;
}

export function formatIssueDate(issue: NewsletterIssue, fields: Intl.DateTimeFormatOptions = {month:"long", day:"numeric", year:"numeric"}) {
  // Previously published editions retain their original UTC issue dates.
  return new Intl.DateTimeFormat("en-US", { ...fields, timeZone: issue.source==="admin" ? "America/New_York" : "UTC" })
    .format(new Date(issue.publishedAt));
}
